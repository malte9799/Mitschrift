import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { MOBILE_QUERY, OVERLAY_QUERY, SHORT_QUERY, useIsMobile } from '@/hooks/useMedia';
import { activateCanvasZoom, createCanvasZoom, useCanvasZoom, type CanvasZoom } from '@/app/docZoom';
import { useEditable } from '@/editor/useEditable';
import { InspectorSlot } from '@/blocks/workspace/InspectorSlot';
import { useCanvasHistory } from '@/blocks/workspace/history';
import { resolveSrc } from '@/editor/image/files';
import { imageFiles, storeImageFile } from '@/editor/image/files';
import { defaultTextStyle, createImageElement, isRichEmpty, themeOf, type RichDoc, type SlideElement } from '../model';
import { addElements, deleteElements, updateElements, updateSlide, useDeck, type DeckRef } from '../ops';
import { makeActions, SLIDE_MIME } from './actions';
import { Inspector, type InspectorTab } from './Inspector';
import { NotesPane } from './NotesPane';
import { SlideRail, newSlide } from './SlideRail';
import { Stage } from './Stage';
import { Toolbar } from './Toolbar';
import { PECtx, type PE } from './ui';

export interface PresentationWorkspaceProps {
  /** Die bearbeitete Präsentation (Editor + Position des `presentation`-Knotens). */
  deck: DeckRef;
  /** Vorführen ab Folie `from` (Index). `presenter`: mit Referentenansicht. */
  onPresent: (from: number, presenter?: boolean) => void;
  /** Nur eingebettet (Vollfenster aus einer Textnotiz): Schließen-Knopf zeigen. */
  onClose?: () => void;
  /** Eingebettet: Titel im eigenen Kopf (Präsentationsnotizen haben den Notiztitel darüber). */
  title?: string;
  /** Nur lesen (gesperrt, geteilt ohne Schreibrecht, Lernmodus). */
  readOnly?: boolean;
  /** Meldet die gerade ausgewählte Folie (Index) – für „Präsentieren ab aktueller Folie“ (⇧⌥⌘P). */
  onActiveSlide?: (index: number) => void;
  /**
   * Notizseite: Die Informationen erscheinen in der rechten App-Leiste (Element dort; `null`, solange sie zu ist),
   * Zoom und Präsentieren übernimmt die App. Nicht gesetzt (Vollfenster): eigene Informationsspalte, Zoom, Präsentieren.
   */
  inspectorHost?: HTMLElement | null;
  /** Zoom der Notizseite (⌘+/⌘−/⌘0, Anzeige in der App-Leiste); ohne ihn führt die Arbeitsfläche einen eigenen. */
  canvasZoom?: CanvasZoom;
}

/** Folien-Editor: Folienleiste, Arbeitsfläche, Informationen, Referentennotizen. */
export function PresentationWorkspace(props: PresentationWorkspaceProps) {
  const deck = useDeck(props.deck);
  if (!deck || !deck.slides.length) return <div className="ws-root ws-empty">Diese Präsentation ist leer oder nicht mehr vorhanden.</div>;
  return <Workspace {...props} />;
}

const TYPING = 'input,textarea,select,[contenteditable="true"],.pe-editing';
const clampN = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function Workspace({ deck: ref, onPresent, onClose, title, readOnly, onActiveSlide, inspectorHost, canvasZoom }: PresentationWorkspaceProps) {
  const noteMode = inspectorHost !== undefined;
  const [ownZoom] = useState(createCanvasZoom);
  const zoomStore = canvasZoom ?? ownZoom;
  const zoom = useCanvasZoom(zoomStore);
  // Vollfenster: ⌘+/⌘−/⌘0 wirken hier und nicht auf die Textnotiz dahinter.
  useEffect(() => (canvasZoom ? undefined : activateCanvasZoom(ownZoom)), [canvasZoom, ownZoom]);
  const deck = useDeck(ref)!;
  const mobile = useIsMobile();
  const editable = useEditable(ref.editor) && !readOnly;
  const history = useCanvasHistory(ref.editor, !noteMode);
  const slides = deck.slides;
  const theme = themeOf(deck.theme);

  const [activeId, setActiveId] = useState<string | undefined>(slides[0]?.id);
  const lastIdx = useRef(0);
  let index = slides.findIndex((s) => s.id === activeId);
  if (index < 0) index = clampN(lastIdx.current, 0, slides.length - 1);
  const slide = slides[index];

  const [sel, setSel] = useState<{ slideId: string; ids: string[] }>({ slideId: slide.id, ids: [] });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [textEditor, setTextEditorState] = useState<Editor | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(() => !window.matchMedia(`${OVERLAY_QUERY}, ${SHORT_QUERY}`).matches);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState<InspectorTab>('format');
  const [notesOpen, setNotesOpen] = useState(() => !window.matchMedia(`${MOBILE_QUERY}, ${SHORT_QUERY}`).matches);

  const editingRef = useRef<string | null>(null);
  /** Folie des bearbeiteten Textes: Duplizierte Folien teilen sich Element-IDs (für „Magisch bewegen“). */
  const editingSlide = useRef<string | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const charRef = useRef<string | undefined>();
  const latest = useRef({ deck, index, slide });
  latest.current = { deck, index, slide };

  const selection = useMemo(() => (sel.slideId === slide.id ? sel.ids.filter((id) => slide.data.elements.some((e) => e.id === id)) : []), [sel, slide]);
  const selected = useMemo(() => slide.data.elements.filter((e) => selection.includes(e.id)), [slide, selection]);

  useEffect(() => {
    lastIdx.current = index;
    if (activeId !== slide.id) setActiveId(slide.id);
    onActiveSlide?.(index);
  }, [index, slide.id, activeId, onActiveSlide]);

  const finishEdit = useCallback(
    (id: string, doc: RichDoc) => {
      if (editingRef.current !== id) return;
      editingRef.current = null;
      setEditingId(null);
      const { deck: d } = latest.current;
      const si = d.slides.findIndex((s) => s.id === editingSlide.current);
      const el = si >= 0 ? d.slides[si].data.elements.find((e) => e.id === id) : undefined;
      if (!el || (el.type !== 'text' && el.type !== 'shape')) return;
      if (el.type === 'text' && el.role === 'free' && isRichEmpty(doc)) {
        deleteElements(ref, si, [id]);
        setSel({ slideId: d.slides[si].id, ids: [] });
        return;
      }
      if (JSON.stringify(doc) === JSON.stringify(el.doc) || (el.type === 'shape' && !el.doc && isRichEmpty(doc))) return;
      updateElements(ref, si, [id], (e) => ({ doc, style: (e as { style?: unknown }).style ?? defaultTextStyle('body', { align: 'center', valign: 'middle', color: 'theme:bg' }) }) as Partial<SlideElement>);
    },
    [ref],
  );
  const commitEdit = useCallback(() => {
    const id = editingRef.current;
    if (!id) return;
    const ed = editorRef.current;
    if (ed && !ed.isDestroyed) finishEdit(id, ed.getJSON() as RichDoc);
    else {
      editingRef.current = null;
      setEditingId(null);
    }
  }, [finishEdit]);

  /** Laufende Texteingabe sichern, ohne sie zu beenden – der Text steht sonst erst nach dem Verlassen des Feldes in der Notiz. */
  const saveDraft = useCallback(() => {
    const id = editingRef.current;
    const ed = editorRef.current;
    if (!id || !ed || ref.editor.isDestroyed) return;
    const si = latest.current.deck.slides.findIndex((s) => s.id === editingSlide.current);
    const el = si >= 0 ? latest.current.deck.slides[si].data.elements.find((e) => e.id === id) : undefined;
    const doc = ed.getJSON() as RichDoc;
    if (!el || (el.type !== 'text' && el.type !== 'shape') || JSON.stringify(doc) === JSON.stringify(el.doc) || isRichEmpty(doc)) return;
    updateElements(ref, si, [id], (e) => ({ doc, style: (e as { style?: unknown }).style ?? defaultTextStyle('body', { align: 'center', valign: 'middle', color: 'theme:bg' }) }) as Partial<SlideElement>);
  }, [ref]);
  const draftRef = useRef(saveDraft);
  draftRef.current = saveDraft;
  // `capture` und Layout-Effekt: beides läuft vor dem Speichern der Notiz selbst.
  useEffect(() => {
    const now = () => draftRef.current();
    window.addEventListener('pagehide', now, true);
    document.addEventListener('visibilitychange', now, true);
    return () => {
      window.removeEventListener('pagehide', now, true);
      document.removeEventListener('visibilitychange', now, true);
    };
  }, []);
  useLayoutEffect(() => () => draftRef.current(), []);

  const setActive = useCallback(
    (i: number | string) => {
      commitEdit();
      const s = typeof i === 'string' ? i : latest.current.deck.slides[clampN(i, 0, latest.current.deck.slides.length - 1)].id;
      setActiveId(s);
    },
    [commitEdit],
  );
  const setSelection = useCallback((ids: string[]) => setSel({ slideId: latest.current.slide.id, ids }), []);
  const startEdit = useCallback(
    (id: string, char?: string) => {
      if (!editable) return;
      if (editingRef.current && editingRef.current !== id) commitEdit();
      editingRef.current = id;
      editingSlide.current = latest.current.slide.id;
      charRef.current = char;
      setEditingId(id);
    },
    [editable, commitEdit],
  );
  // Auswahl wechselt weg vom bearbeiteten Element: Text übernehmen.
  useEffect(() => {
    if (editingId && slide.data.elements.some((e) => e.id === editingId) && !selection.includes(editingId)) commitEdit();
  }, [editingId, selection, slide, commitEdit]);
  // Bearbeitung nach Wechsel der Folie oder Sperre beenden.
  useEffect(() => {
    if (!editable && editingRef.current) commitEdit();
  }, [editable, commitEdit]);

  const insertImage = useCallback(
    async (src: string) => {
      // Das Bild gehört auf die Folie, auf der es gewählt wurde – auch wenn inzwischen eine andere aktiv ist.
      const slideId = latest.current.slide.id;
      const url = await resolveSrc(src);
      const natural = await new Promise<{ w: number; h: number }>((res) => {
        const im = new Image();
        im.onload = () => res({ w: im.naturalWidth || 800, h: im.naturalHeight || 600 });
        im.onerror = () => res({ w: 800, h: 600 });
        im.src = url;
      });
      const { deck: d } = latest.current;
      const idx = d.slides.findIndex((s) => s.id === slideId);
      if (idx < 0) return;
      const sl = d.slides[idx];
      const empty = sl.data.elements.find((e) => e.type === 'image' && !e.src && (selection.length === 0 || selection.includes(e.id)));
      if (empty) {
        updateElements(ref, idx, [empty.id], () => ({ src }) as Partial<SlideElement>);
        setSel({ slideId: sl.id, ids: [empty.id] });
        return;
      }
      const el = createImageElement(src, natural, d.aspect);
      addElements(ref, idx, [el]);
      setSel({ slideId: sl.id, ids: [el.id] });
    },
    [ref, selection],
  );

  const pe: PE = {
    ref,
    deck,
    theme,
    slide,
    index,
    editable,
    mobile,
    selection,
    selected,
    setSelection,
    setActive,
    editingId,
    startEdit,
    editingChar: () => charRef.current,
    finishEdit,
    commitEdit,
    textEditor,
    setTextEditor: (e) => {
      editorRef.current = e;
      setTextEditorState(e);
    },
    patch: (ids, fn) => void updateElements(ref, index, ids, fn),
    insertImage: (src) => void insertImage(src),
    updateSlide: (fn) => void updateSlide(ref, index, fn),
  };
  const act = makeActions(pe);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest(TYPING)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (mod && !e.altKey && k === 'z') {
      if (!editable) return;
      done();
      if (e.shiftKey) history.redo();
      else history.undo();
      return;
    }
    if (mod && k === 'y' && editable) {
      done();
      history.redo();
      return;
    }
    // Werkzeugleiste: Nach „Form“, „Text“ usw. bleibt der Fokus auf dem Knopf. Tasten wie Entf oder Pfeile sollen
    // dann trotzdem auf die Auswahl wirken (wie in Keynote) – nur Enter/Leertaste gehören dem Knopf.
    const inToolbar = !!t.closest('.ws-toolbar') && !t.closest('.b-pop');
    if (inToolbar && (e.key === 'Enter' || e.key === ' ')) return;
    if (!inToolbar && t.closest('.ws-inspector,.pe-notes,.b-pop,.ws-rail')) {
      if (!t.closest('.ws-rail')) return;
      if (!mod) return;
    }
    if (mod && k === 'a') {
      done();
      act.selectAll();
      return;
    }
    if (mod && k === 'd' && editable) {
      done();
      act.duplicate();
      return;
    }
    if (mod && (e.code === 'BracketRight' || e.code === 'BracketLeft') && editable) {
      done();
      const fwd = e.code === 'BracketRight';
      act.order(e.altKey ? (fwd ? 'front' : 'back') : fwd ? 'forward' : 'backward');
      return;
    }
    if (mod || t.closest('.ws-rail')) return;

    if (e.key === 'Escape') {
      if (selection.length) {
        done();
        setSelection([]);
      }
      return;
    }
    if (editable && selection.length && (e.key === 'Backspace' || e.key === 'Delete')) {
      done();
      act.remove();
      return;
    }
    if (editable && e.key === 'Enter' && selected.length === 1 && (selected[0].type === 'text' || selected[0].type === 'shape') && !selected[0].locked) {
      done();
      startEdit(selected[0].id);
      return;
    }
    if (e.key.startsWith('Arrow')) {
      done();
      if (selection.length) {
        if (!editable) return;
        const d = e.shiftKey ? 10 : 1;
        act.nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
      } else setActive(index + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      done();
      setActive(index + (e.key === 'PageDown' ? 1 : -1));
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      done();
      setActive(e.key === 'Home' ? 0 : slides.length - 1);
      return;
    }
    // Lostippen auf einem ausgewählten Textfeld beginnt die Bearbeitung.
    if (editable && e.key.length === 1 && e.key !== ' ' && !e.altKey && selected.length === 1 && (selected[0].type === 'text' || selected[0].type === 'shape') && !selected[0].locked) {
      done();
      startEdit(selected[0].id, e.key);
    }
  };

  const typing = (e: React.ClipboardEvent) => !!(e.target as HTMLElement).closest(TYPING);
  const onCopy = (e: React.ClipboardEvent) => {
    if (typing(e) || !selection.length) return;
    act.copy(e);
  };
  const onCut = (e: React.ClipboardEvent) => {
    if (typing(e) || !editable || !selection.length) return;
    act.cut(e);
  };
  const onPaste = async (e: React.ClipboardEvent) => {
    if (typing(e) || !editable) return;
    const files = imageFiles(e.clipboardData);
    const text = e.clipboardData.getData('text/plain');
    e.preventDefault();
    if (files.length) {
      for (const f of files) void insertImage((await storeImageFile(f)).src);
      return;
    }
    act.paste(text, e.clipboardData.getData(SLIDE_MIME));
  };

  return (
    <PECtx.Provider value={pe}>
      <div className={`ws-root${noteMode ? ' is-embedded' : ''}${mobile ? ' is-mobile' : ''}${editable ? '' : ' is-readonly'}`} tabIndex={-1} data-own-keys="" onKeyDown={onKeyDown} onCopy={onCopy} onCut={onCut} onPaste={onPaste}>
        <Toolbar
          history={history}
          window={
            noteMode
              ? undefined
              : {
                  title: title || 'Präsentation',
                  zoom: zoomStore,
                  inspectorOpen: mobile ? sheetOpen : inspectorOpen,
                  toggleInspector: editable ? () => (mobile ? setSheetOpen((v) => !v) : setInspectorOpen((v) => !v)) : undefined,
                  onPresent: (from, presenter) => {
                    commitEdit();
                    onPresent(from === 'start' ? 0 : index, presenter);
                  },
                  onClose,
                }
          }
        />
        <div className="ws-main">
          <SlideRail />
          <div className="ws-center">
            <Stage zoom={zoom} onZoom={zoomStore.set} />
            <NotesPane open={notesOpen} onToggle={() => setNotesOpen((v) => !v)} />
          </div>
          <InspectorSlot host={inspectorHost} mobile={mobile} open={editable && (mobile ? sheetOpen : inspectorOpen)} onClose={() => setSheetOpen(false)}>
            {editable ? <Inspector tab={tab} setTab={setTab} /> : <p className="ws-hint">Nur Lesen – diese Präsentation lässt sich hier nicht bearbeiten.</p>}
          </InspectorSlot>
        </div>
      </div>
    </PECtx.Provider>
  );
}

export { newSlide };
