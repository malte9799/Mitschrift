import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Navigate, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { NoteEditor } from '@/editor/NoteEditor';
import { EditorSidebar } from '@/editor/EditorSidebar';
import { CommentsPanel } from './CommentsPanel';
import { useShellView } from './shellView';
import { useNote } from '@/hooks/useNote';
import { useNoteCollab } from '@/sync/useNoteCollab';
import { Icon } from '@/ui/Icon';
import { deleteNote, trashMessage } from './actions';
import { storage } from '@/storage';
import { NoteTags } from './NoteTags';
import { NoteProperties } from './NoteProperties';
import { NoteBreadcrumbs, NoteRelations } from './NoteRelations';
import type { LayoutContext } from './AppLayout';
import { setActiveNote } from './activeNote';
import { SplitPicker } from './SplitPicker';
import { pruneTabs, setActivePane, setSplit, useActivePane, useTabs } from './tabs';
import { useNotes } from '@/hooks/useNotes';
import { useIsMobile } from '@/hooks/useMedia';
import { Popover } from '@/blocks/collection/Popover';
import { leaveNote } from './draftNotes';
import { markViewed } from './recentViews';
import { confirmDialog } from '@/ui/Dialog';
import { formatShortcut } from '@/ui/shortcut';
import { activateCanvasZoom, createCanvasZoom, resetZoom, useActiveZoom, useDocZoom } from './docZoom';
import { contentKind, type NoteKind } from './noteKind';
import { onExternalChange } from '@/storage/changes';
import { HistoryDialog } from '@/editor/history/HistoryDialog';
import type { PMNode } from '@/export/model';
import { Presentation, buildSlides, slideAt } from './Presentation';
import type { InkDoc } from '@/blocks/ink/model';
import { noteInkRef, readInk } from '@/blocks/ink/ops';
import { InkPresentation } from '@/blocks/ink/InkPresentation';
import { InkWorkspace } from '@/blocks/ink/editor/InkWorkspace';
import { noteDeckRef, readDeck } from '@/blocks/presentation/ops';
import { PresentationWorkspace } from '@/blocks/presentation/editor/PresentationWorkspace';
import { DeckPresentation } from '@/blocks/presentation/present/DeckPresentation';
import type { Deck } from '@/blocks/presentation/model';
import { SharePopover } from './SharePopover';
import { clearShareRequest, useShareRequest } from './shareStore';
import { useItemShare } from '@/sync/sharing';

const PANEL_KEY = 'mitschrift-panel-open';

/** Eine Notiz: Kopfleiste (Modus-Umschalter), großer Titel, Editor, rechte Block-Leiste. */
export function NotePage() {
  const { id = '' } = useParams<{ id: string }>();
  const { split, tabs } = useTabs();
  const notes = useNotes();
  // Gelöschte Notizen aus Tabs und Teilung nehmen (nur, wenn sie auch im Speicher wirklich fehlen).
  useEffect(() => {
    if (!notes) return;
    const known = new Set(notes.map((n) => n.id));
    const missing = [...tabs.map((t) => t.slice(3)), ...(split ? [split] : [])].filter((t) => !known.has(t));
    if (!missing.length) return;
    void Promise.all(missing.map((m) => storage.getNote(m))).then((found) => {
      const alive = new Set(known);
      missing.forEach((m, i) => found[i] && alive.add(m));
      pruneTabs(alive);
    });
  }, [notes, tabs, split]);
  const showSplit = !!split && split !== id;
  return (
    <div className="note-workspace">
      <div className="note-split">
        <NotePane id={id} split={showSplit} />
        {showSplit && <NotePane key={split} id={split} split secondary />}
      </div>
    </div>
  );
}

function NotePane({ id, split, secondary }: { id: string; split: boolean; secondary?: boolean }) {
  // Wurde die offene Notiz im Ordner von außen geändert, Editor mit dem neuen Stand neu aufbauen.
  const [revision, setRevision] = useState(0);
  useEffect(() => onExternalChange((c) => c.notes.includes(id) && setRevision((r) => r + 1)), [id]);
  return <NoteScreen key={`${id}:${revision}`} id={id} split={split} secondary={secondary} />;
}

function NoteScreen({ id, split = false, secondary = false }: { id: string; split?: boolean; secondary?: boolean }) {
  const activePane = useActivePane();
  const mine = secondary ? activePane === 'split' : activePane === 'main';
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const [pickAnchor, setPickAnchor] = useState<HTMLElement | null>(null);
  const { note, loading, saved, failed, save } = useNote(id);
  const collab = useNoteCollab(id);
  const docZoom = useDocZoom();
  // Ansage nur, wenn der Zustand eine Weile stabil ist – sonst plappert der Screenreader bei jedem Tastendruck.
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    if (failed) return setAnnounce('Nicht gespeichert – wird erneut versucht');
    if (!saved) return setAnnounce('');
    const t = window.setTimeout(() => setAnnounce('Gespeichert'), 2000);
    return () => window.clearTimeout(t);
  }, [saved, failed]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [learning, setLearning] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [presenting, setPresenting] = useState<{ doc: PMNode; start: number } | null>(null);
  /**
   * Art der Notiz: Präsentation und Handschrift haben eine eigene Arbeitsfläche statt des Text-Editors.
   * Beim Öffnen festgelegt (der Inhalt wechselt die Art nicht).
   */
  const kindRef = useRef<NoteKind | null>(null);
  if (note && kindRef.current === null) kindRef.current = contentKind(note.content);
  const kind = kindRef.current ?? 'text';
  const isDeck = kind === 'deck';
  const isInk = kind === 'ink';
  const isCanvas = isDeck || isInk;
  const [deckPresenting, setDeckPresenting] = useState<{ deck: Deck; start: number; presenter: boolean } | null>(null);
  const [inkPresenting, setInkPresenting] = useState<{ ink: InkDoc; start: number } | null>(null);
  /** Aktuelle Folie bzw. Seite. */
  const canvasIndex = useRef(0);
  /** Arbeitsfläche: Hier landen ihre Informationen (rechte Leiste). */
  const [inspectorHost, setInspectorHost] = useState<HTMLElement | null>(null);
  const [canvasZoom] = useState(createCanvasZoom);
  useEffect(() => (mine && isCanvas ? activateCanvasZoom(canvasZoom) : undefined), [mine, isCanvas, canvasZoom]);
  const shownZoom = useActiveZoom();
  const [panelOpen, setPanelOpen] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) !== '0' && window.innerWidth > 1100;
    } catch {
      return true;
    }
  });
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();
  const navigate = useNavigate();
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!secondary) document.title = note ? `${note.title || 'Ohne Titel'} – Mitschrift` : 'Mitschrift';
  }, [note?.title, secondary]);

  // Nur bewusstes Umschalten merken – nicht das automatische Ausblenden auf schmalen Fenstern.
  const mobile = useIsMobile();
  const { right: rightView } = useShellView();
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [shareAnchor, setShareAnchor] = useState<HTMLElement | null>(null);
  const shareBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const itemShare = useItemShare(id);
  const shared = !!(itemShare.own || itemShare.via);
  // „Teilen …“ aus Menüleiste oder Kontextmenü: Popover an dem Knopf öffnen, der gerade sichtbar ist.
  const shareReq = useShareRequest();
  useEffect(() => {
    if (!shareReq || shareReq.noteId !== id || secondary) return;
    clearShareRequest();
    const visible = (el: HTMLElement | null) => (el && el.getClientRects().length ? el : null);
    setShareAnchor(visible(shareReq.anchor ?? null) ?? visible(shareBtn.current) ?? visible(moreBtn.current));
  }, [shareReq, id, secondary]);
  // Auf dem Handy ist die Block-Leiste ein Blatt von unten und startet immer zu.
  useEffect(() => {
    if (mobile) setPanelOpen(false);
  }, [mobile]);
  const togglePanel = () =>
    setPanelOpen((o) => {
      if (mobile) return !o;
      try {
        localStorage.setItem(PANEL_KEY, o ? '0' : '1');
      } catch {
        /* ignorieren */
      }
      return !o;
    });

  // Titel-Textarea wächst mit dem Inhalt – auch wenn er durch Zoom, Fensterbreite oder nachgeladene
  // Schrift anders umbricht (sonst würde die zweite Zeile abgeschnitten).
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const fit = () => {
      el.style.height = '0';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    void document.fonts?.ready.then(fit);
    return () => ro.disconnect();
  }, [note?.title, loading, docZoom]);

  // Neue, leere Notiz: Titel direkt fokussieren.
  useEffect(() => {
    if (note && !note.title && !note.content) titleRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur nach dem Laden
  }, [loading]);

  // Menüleiste über die geöffnete Notiz informieren.
  useEffect(() => {
    if (!note || !mine) return;
    setActiveNote({
      note,
      kind,
      // Präsentation und Handschrift: Menü-Befehle (Format, Blöcke einfügen) dürfen nicht in den unsichtbaren Text-Editor schreiben.
      editor: isCanvas ? null : editor,
      canvasEditor: isCanvas ? editor : null,
      canvasIndex: isCanvas ? () => canvasIndex.current : undefined,
      saved,
      learning,
      // Auf der Arbeitsfläche gibt es nichts zu üben – der Lernmodus sperrte sie nur, ohne sichtbaren Weg zurück.
      setLearning: isCanvas ? () => undefined : setLearning,
      panelOpen,
      togglePanel,
      toggleStar: () => save({ starred: !note.starred }),
      toggleTemplate: () => save({ template: !note.template }),
      remove: onDelete,
      openHistory: () => setHistoryOpen(true),
      present,
      presentDeck: isDeck ? (from, presenter) => presentDeck(from === 'start' ? 0 : canvasIndex.current, presenter) : undefined,
      pickSplit: (anchor) => setPickAnchor((open) => (open ? null : anchor)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Funktionen ändern sich nur mit diesen Werten
  }, [note, editor, saved, learning, panelOpen, mine]);
  useEffect(
    () => () => {
      if (mineRef.current) setActiveNote(null);
      // Rechte Seite geschlossen: Menü und Kürzel gehören wieder dem Hauptbereich.
      if (secondary) setActivePane('main');
    },
    [secondary],
  );
  useEffect(() => () => leaveNote(id), [id]);

  // Für „Zuletzt angesehen“ auf der Startseite.
  const found = !!note;
  useEffect(() => {
    if (found) markViewed(id);
  }, [id, found]);

  if (loading) return null;
  if (!note) return secondary ? <SplitGone /> : <Navigate to="/" replace />;

  function presentDeck(from: number, presenter = false) {
    // Offene Texteingabe (Folie, Notizen) übernehmen, sonst zeigt die Vorführung den alten Stand.
    (document.activeElement as HTMLElement | null)?.blur?.();
    const deck = editor ? readDeck(noteDeckRef(editor)) : null;
    if (deck) setDeckPresenting({ deck, start: from, presenter });
  }

  function present(fromCursor = false) {
    if (!note) return;
    if (isDeck) return presentDeck(fromCursor ? canvasIndex.current : 0);
    if (isInk) {
      const ink = editor ? readInk(noteInkRef(editor)) : null;
      if (ink) setInkPresenting({ ink, start: fromCursor ? canvasIndex.current : 0 });
      return;
    }
    let doc: PMNode = { type: 'doc', content: [] };
    try {
      doc = editor ? (editor.getJSON() as PMNode) : note.content ? JSON.parse(note.content) : doc;
    } catch {
      /* kaputter Inhalt: leere Präsentation statt Absturz */
    }
    const start = fromCursor && editor ? slideAt(buildSlides(doc), editor.state.selection.$from.index(0)) : 0;
    setPresenting({ doc, start });
  }

  async function onDelete() {
    const hasChildren = (await storage.listNotes()).some((n) => n.parentId === id);
    if (!(await confirmDialog(trashMessage(note?.title ?? '', hasChildren), { confirmLabel: 'In den Papierkorb' }))) return;
    await deleteNote(id);
    if (secondary) setSplit(null);
    else navigate('/');
  }

  // In der geteilten Ansicht ist kein Platz für die Block-Leiste.
  const showPanel = panelOpen && !learning && editor && !split;

  /**
   * Klick in den Spalt zwischen Titel/Tags und der ersten Zeile fügt ganz oben eine
   * leere Zeile ein – außer die erste Zeile ist schon leer, dann wird sie nur fokussiert.
   */
  function insertLineAtTop(e: React.MouseEvent, dom: HTMLElement): boolean {
    if (!editor) return false;
    const target = e.target as HTMLElement;
    if ((dom.contains(target) && target !== dom) || target.closest('.note-title, .note-tags, .learn-banner')) return false;
    const first = dom.firstElementChild;
    const header = (e.currentTarget as HTMLElement).querySelector('.note-tags') ?? titleRef.current;
    if (!first || !header) return false;
    if (e.clientY >= first.getBoundingClientRect().top || e.clientY <= header.getBoundingClientRect().bottom) return false;
    e.preventDefault();
    const top = editor.state.doc.firstChild;
    if (!(top?.type.name === 'paragraph' && top.content.size === 0)) {
      editor.chain().insertContentAt(0, { type: 'paragraph' }).run();
    }
    // Synchron fokussieren, damit schnelles Tippen nicht verloren geht.
    dom.focus({ preventScroll: true });
    editor.commands.setTextSelection(1);
    editor.commands.focus(null, { scrollIntoView: false });
    return true;
  }

  /** Klick in den leeren Bereich unter dem Text setzt den Cursor ans Ende der letzten Zeile. */
  function focusEndBelowEditor(e: React.MouseEvent) {
    if (!editor || learning || e.button !== 0) return;
    // Vollfenster und Vorführungen von Blöcken hängen am body, ihre Klicks kommen über den React-Baum trotzdem hier an.
    if (!e.currentTarget.contains(e.target as Node)) return;
    // Randnotizen, Menüs und die Text-Toolbar (Portale, aber im React-Baum unter <main>) behandeln Klicks selbst –
    // die Toolbar schwebt oft über der ersten Zeile und würde sonst eine Leerzeile darüber anlegen.
    if ((e.target as Element).closest?.('.c-side-note, .b-pop, .note-relations, .note-crumbs, .c-editor-toolbar')) return;
    const dom = editor.view.dom as HTMLElement;
    if (insertLineAtTop(e, dom)) return;
    if (dom.contains(e.target as Node) || e.clientY <= dom.getBoundingClientRect().bottom) return;
    e.preventDefault();
    const { doc } = editor.state;
    // Endet die Notiz mit einem Nicht-Text-Block (Quiz, Diagramm …), eine leere Zeile anhängen.
    if (!doc.lastChild?.isTextblock) editor.chain().insertContentAt(doc.content.size, { type: 'paragraph' }).run();
    // Nicht scrollen – nur den Cursor setzen.
    dom.focus({ preventScroll: true });
    editor.commands.focus('end', { scrollIntoView: false });
  }

  return (
    <div className={`note-screen${showPanel ? ' has-panel' : ''}${secondary ? ' is-secondary' : ''}`} onPointerDownCapture={() => setActivePane(secondary ? 'split' : 'main')} onFocusCapture={() => setActivePane(secondary ? 'split' : 'main')}>
      <header className="note-bar">
        <div className="note-bar-left">
          {!secondary && (
            <button
              type="button"
              className="icon-btn"
              onClick={toggleSidebar}
              aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}
            >
              <Icon name="menu" />
            </button>
          )}
          <span
            className={`save-dot${saved ? ' is-saved' : ''}${failed ? ' is-failed' : ''}`}
            aria-hidden="true"
            title={failed ? 'Nicht gespeichert – wird erneut versucht' : saved ? 'Gespeichert' : 'Speichert …'}
          />
          {/* Live-Region für Screenreader: meldet nur „Gespeichert“ (verzögert) und Fehler, nie das ständige „Speichert …“. */}
          <span className="sr-only" role="status" aria-live="polite">
            {announce}
          </span>
        </div>

        {!isCanvas && <div className="mode-switch" role="tablist" aria-label="Modus">
          {(
            [
              ['edit', 'Bearbeiten', 'pencil'],
              ['learn', 'Lernen', 'play'],
            ] as const
          ).map(([mode, label, icon]) => {
            const active = (mode === 'learn') === learning;
            return (
              <button key={mode} type="button" role="tab" aria-selected={active} className={active ? 'active' : ''} onClick={() => setLearning(mode === 'learn')}>
                {active && <motion.span layoutId="mode-pill" className="mode-pill" transition={{ type: 'spring', bounce: 0.25, duration: 0.45 }} />}
                <Icon name={icon} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>}

        <div className="note-bar-right">
          {Math.round(shownZoom * 100) !== 100 && (
            <button type="button" className="zoom-badge desk-only in-topbar" onClick={resetZoom} title={`Originalgröße (${formatShortcut('⌘0')})`} aria-label={`Zoom ${Math.round(shownZoom * 100)} %, zurücksetzen`}>
              {Math.round(shownZoom * 100)} %
            </button>
          )}
          {/* Teilen, Exportieren, Transferieren */}
          {!secondary && (
            <button ref={shareBtn} type="button" className="share-btn desk-only in-topbar" onClick={(e) => setShareAnchor(shareAnchor ? null : e.currentTarget)} title="Teilen, exportieren, transferieren" aria-haspopup="dialog">
              <Icon name={shared ? 'group' : 'link'} /> {shared ? 'Geteilt' : 'Teilen'}
            </button>
          )}
          <button type="button" className="icon-btn desk-only in-topbar" onClick={() => present()} aria-label="Präsentieren" title={`Präsentieren (${formatShortcut('⌥⌘P')})`}>
            <Icon name="present" />
          </button>
          {secondary ? (
            <button type="button" className="icon-btn" onClick={() => setSplit(null)} aria-label="Geteilte Ansicht schließen" title="Geteilte Ansicht schließen">
              <Icon name="x" />
            </button>
          ) : (
            <button
              type="button"
              className={`icon-btn desk-only in-topbar${split ? ' active' : ''}`}
              onClick={(e) => (split ? setSplit(null) : setPickAnchor(pickAnchor ? null : e.currentTarget))}
              aria-label={split ? 'Geteilte Ansicht schließen' : 'Geteilte Ansicht: zweite Notiz rechts öffnen'}
              title={split ? 'Geteilte Ansicht schließen' : 'Zweite Notiz rechts öffnen'}
            >
              <Icon name="compare" />
            </button>
          )}
          {!learning && !secondary && !split && (
            <button
              type="button"
              className={`icon-btn in-topbar${panelOpen ? ' active' : ''}`}
              onClick={togglePanel}
              aria-label={isCanvas ? (panelOpen ? 'Informationen ausblenden' : 'Informationen einblenden') : panelOpen ? 'Block-Leiste ausblenden' : mobile ? 'Block einfügen oder Text formatieren' : 'Block-Leiste einblenden'}
              title={isCanvas ? 'Informationen' : 'Blöcke & Format'}
            >
              <Icon name={mobile ? (isCanvas ? 'sliders' : 'plus') : 'sidebar'} />
            </button>
          )}
          {/* Handy: Präsentieren und Zoom wandern in ein Menü, die Leiste bleibt übersichtlich. */}
          {!secondary && (
            <button ref={moreBtn} type="button" className="icon-btn mobile-only" onClick={(e) => setMoreAnchor(moreAnchor ? null : e.currentTarget)} aria-label="Weitere Aktionen" aria-haspopup="menu">
              <Icon name="more" />
            </button>
          )}
        </div>
      </header>

      <motion.main className={`note-page${isCanvas ? ' is-canvas' : ''}`} onMouseDown={isCanvas ? undefined : focusEndBelowEditor} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}>
        <NoteBreadcrumbs id={id} />
        <textarea
          ref={titleRef}
          className="note-title"
          rows={1}
          value={note.title}
          placeholder="Ohne Titel"
          readOnly={learning}
          onChange={(e) => save({ title: e.target.value.replace(/\n/g, ' ') })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || (e.key === 'ArrowDown' && e.currentTarget.selectionStart === e.currentTarget.value.length)) {
              e.preventDefault();
              // Präsentation, Handschrift: Der Text-Editor ist unsichtbar, Fokus nur aus dem Titel nehmen.
              if (isCanvas) return e.currentTarget.blur();
              if (!editor) return;
              // Synchron fokussieren – Tiptaps focus() wartet einen Frame, schnelle Eingaben landeten sonst im Titel.
              (editor.view.dom as HTMLElement).focus();
              editor.commands.focus('start');
            }
          }}
        />
        <NoteTags value={note.tags} readOnly={learning} onChange={(tags) => save({ tags })} />
        {!isCanvas && <NoteProperties note={note} readOnly={learning} onChange={(props) => save({ props })} />}
        <AnimatePresence>
          {learning && (
            <motion.p className="learn-banner" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <Icon name="play" /> Lernmodus – Lücken ausfüllen, Karten umdrehen, Quiz lösen.
            </motion.p>
          )}
        </AnimatePresence>
        {collab !== null && (
          <NoteEditor
            noteId={id}
            content={note.content}
            learning={learning}
            onChange={(json) => save({ content: json })}
            onEditorReady={setEditor}
            collab={collab}
            renderBody={
              isDeck
                ? (ed) => (
                    <PresentationWorkspace
                      deck={noteDeckRef(ed)}
                      readOnly={learning}
                      inspectorHost={inspectorHost}
                      canvasZoom={canvasZoom}
                      onActiveSlide={(i) => (canvasIndex.current = i)}
                      onPresent={(from, presenter) => {
                        canvasIndex.current = from;
                        presentDeck(from, presenter);
                      }}
                    />
                  )
                : isInk
                  ? (ed) => <InkWorkspace ink={noteInkRef(ed)} readOnly={learning} inspectorHost={inspectorHost} canvasZoom={canvasZoom} onActivePage={(i) => (canvasIndex.current = i)} />
                  : undefined
            }
          />
        )}
        {!isCanvas && <NoteRelations id={id} readOnly={learning} editor={editor} />}
      </motion.main>

      {moreAnchor && (
        <Popover anchor={moreAnchor} onClose={() => setMoreAnchor(null)} align="end" label="Weitere Aktionen">
          <div className="b-pop-list">
            <button type="button" className="b-pop-item" onClick={() => { const a = moreAnchor; setMoreAnchor(null); setShareAnchor(a); }}>
              <Icon name={shared ? 'group' : 'link'} className="b-pop-icon" /> {shared ? 'Geteilt' : 'Teilen'}
            </button>
            <button type="button" className="b-pop-item" onClick={() => { setMoreAnchor(null); present(); }}>
              <Icon name="present" className="b-pop-icon" /> {isCanvas ? 'Ab Anfang präsentieren' : 'Präsentieren'}
            </button>
            {isCanvas && (
              <button type="button" className="b-pop-item" onClick={() => { setMoreAnchor(null); present(true); }}>
                <Icon name="present" className="b-pop-icon" /> {isInk ? 'Ab dieser Seite' : 'Ab dieser Folie'}
              </button>
            )}
            {isDeck && (
              <button type="button" className="b-pop-item" onClick={() => { setMoreAnchor(null); presentDeck(canvasIndex.current, true); }}>
                <Icon name="laptop" className="b-pop-icon" /> Mit Referentenansicht
              </button>
            )}
            {Math.round(shownZoom * 100) !== 100 && (
              <button type="button" className="b-pop-item" onClick={() => { setMoreAnchor(null); resetZoom(); }}>
                <Icon name="expand" className="b-pop-icon" /> Zoom {Math.round(shownZoom * 100)} % zurücksetzen
              </button>
            )}
            <button type="button" className="b-pop-item" onClick={() => { setMoreAnchor(null); setHistoryOpen(true); }}>
              <Icon name="clock" className="b-pop-icon" /> Verlauf
            </button>
          </div>
        </Popover>
      )}

      {shareAnchor && <SharePopover anchor={shareAnchor} note={note} onClose={() => setShareAnchor(null)} />}

      {pickAnchor && <SplitPicker anchor={pickAnchor} currentId={id} onClose={() => setPickAnchor(null)} />}

      {historyOpen && <HistoryDialog note={note} onClose={() => setHistoryOpen(false)} />}

      {deckPresenting && (
        <DeckPresentation
          deck={deckPresenting.deck}
          startAt={deckPresenting.start}
          presenter={deckPresenting.presenter}
          onSlideChange={(i) => (canvasIndex.current = i)}
          onClose={() => setDeckPresenting(null)}
        />
      )}
      {inkPresenting && <InkPresentation ink={inkPresenting.ink} startAt={inkPresenting.start} onPageChange={(i) => (canvasIndex.current = i)} onClose={() => setInkPresenting(null)} />}
      {presenting && <Presentation note={note} doc={presenting.doc} startAt={presenting.start} onClose={() => setPresenting(null)} />}

      <AnimatePresence>
        {showPanel && (
          <>
            {mobile && (
              <motion.div className="sheet-backdrop" onClick={() => setPanelOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            )}
          <motion.div
            className={`note-panel${mobile ? ' is-sheet' : ''}`}
            role={mobile ? 'dialog' : undefined}
            aria-label={mobile ? (isCanvas ? 'Informationen' : 'Blöcke und Format') : undefined}
            initial={mobile ? { y: '100%' } : { x: 40, opacity: 0 }}
            animate={mobile ? { y: 0 } : { x: 0, opacity: 1 }}
            exit={mobile ? { y: '100%' } : { x: 40, opacity: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.35 }}
            // Ein Block ist eingefügt: Blatt zu, damit man ihn sieht und gleich weiterschreiben kann.
            onClickCapture={(e) => {
              if (mobile && (e.target as HTMLElement).closest('[data-block-insert]')) setTimeout(() => setPanelOpen(false), 150);
            }}
          >
            {mobile && (
              <div className="sheet-head">
                <span className="sheet-grab" aria-hidden="true" />
                <button type="button" className="sheet-done" onClick={() => setPanelOpen(false)}>
                  Fertig
                </button>
              </div>
            )}
            {isCanvas ? (
              <div className="ws-panel-host" ref={setInspectorHost} />
            ) : rightView === 'comments' && !mobile ? (
              <CommentsPanel editor={editor} />
            ) : (
              <EditorSidebar editor={editor} note={note} onToggleStar={() => save({ starred: !note.starred })} onDelete={onDelete} onOpenHistory={() => setHistoryOpen(true)} />
            )}
          </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Die Notiz rechts gibt es nicht mehr: Teilung aufheben. */
function SplitGone() {
  useEffect(() => setSplit(null), []);
  return null;
}
