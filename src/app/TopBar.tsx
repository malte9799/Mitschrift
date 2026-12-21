import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Icon, type IconName } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { useTags } from '@/hooks/useTags';
import { NotePreview } from './NotePreview';
import { createNote } from './actions';
import { useActiveNote } from './activeNote';
import { resetZoom, useActiveZoom } from './docZoom';
import { PanelMenu, PresentMenu, SidebarMenu } from './ShellMenus';
import { showContextMenu } from '@/ui/contextMenu';
import { formatShortcut } from '@/ui/shortcut';
import { noteHref } from './noteLinks';
import { NEW_KINDS, noteIcon } from './noteKind';
import { requestShare } from './shareStore';
import { useItemShare } from '@/sync/sharing';
import { closeTab, HOME, isDoc, openInNewTab, setSplit, useTabs, visit } from './tabs';

/** Ansichten auf dem Home-Platz. */
const views: Record<string, [string, IconName]> = {
  '/': ['Alle Dokumente', 'file'],
  '/graph': ['Graph', 'graph'],
  '/aufgaben': ['Aufgaben', 'checkbox'],
  '/kalender': ['Kalender', 'calendar'],
  '/lernen': ['Lernen', 'cards'],
  '/glossar': ['Glossar', 'book'],
  '/verbinden': ['Verbinden', 'link'],
  '/dateien': ['Dateien', 'folder'],
  '/papierkorb': ['Papierkorb', 'trash'],
};

/** Ruhig auslaufend, ohne Federn. */
const ease = { duration: 0.22, ease: [0.22, 1, 0.36, 1] } as const;

/**
 * Legt die Markierung unter den aktiven Tab. Sie wird wirklich verschoben und in der Breite geändert
 * (nicht skaliert) – skaliert verzöge sich der Rahmen zum Oval. Der ResizeObserver führt sie nach,
 * während Tabs auf- und zugehen.
 */
function useTabPill() {
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    const pill = pillRef.current;
    if (!bar || !pill) return;
    const place = () => {
      const tab = bar.querySelector<HTMLElement>('.tab.is-active');
      pill.style.opacity = tab ? '1' : '0';
      if (!tab) return;
      pill.style.left = `${tab.offsetLeft}px`;
      pill.style.width = `${tab.offsetWidth}px`;
    };
    place();
    const ro = new ResizeObserver(place);
    for (const el of bar.querySelectorAll('.tab')) ro.observe(el);
    // Erst nach dem ersten Platzieren gleiten, sonst fährt sie beim Laden von links herein.
    const frame = requestAnimationFrame(() => pill.classList.add('is-ready'));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  });
  return { barRef, pillRef };
}

/**
 * Stabile Schlüssel je Tab-Platz: Wechselt nur das Dokument im Tab, bleibt der Tab stehen –
 * sonst sähe jeder Klick in der Seitenleiste wie Schließen und neu Öffnen aus.
 */
function useTabKeys(tabs: string[]) {
  const ref = useRef<{ tabs: string[]; keys: number[]; next: number }>({ tabs: [], keys: [], next: 0 });
  const prev = ref.current;
  if (prev.tabs !== tabs) {
    let next = prev.next;
    const keys =
      tabs.length === prev.tabs.length
        ? prev.keys
        : tabs.map((t) => {
            const at = prev.tabs.indexOf(t);
            return at >= 0 ? prev.keys[at]! : next++;
          });
    ref.current = { tabs, keys, next };
  }
  return ref.current.keys;
}

/** Oberste Zeile über dem Blatt: Seitenleiste ein/aus und die offenen Tabs. In der Mac-App zugleich Titelleiste. */
export function TopBar({ sidebarOpen, toggleSidebar }: { sidebarOpen: boolean; toggleSidebar: () => void }) {
  const { tabs, split } = useTabs();
  const notes = useNotes();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => visit(pathname), [pathname]);
  // Das Haus führt zurück zur zuletzt offenen Ansicht.
  const home = !isDoc(pathname);
  const keys = useTabKeys(tabs);
  const note = useActiveNote();
  const zoom = useActiveZoom();
  const { barRef, pillRef } = useTabPill();
  const tags = useTags();
  // Vorschau erst nach kurzem Verweilen – beim Überstreichen der Leiste soll nichts aufblitzen.
  const [preview, setPreview] = useState<{ path: string; left: number; top: number } | null>(null);
  const previewTimer = useRef(0);
  function hidePreview() {
    window.clearTimeout(previewTimer.current);
    setPreview(null);
  }
  function showPreview(path: string, el: HTMLElement) {
    window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(r.left + r.width / 2 - 130, window.innerWidth - 268));
      setPreview({ path, left, top: r.bottom + 8 });
    }, 350);
  }
  useEffect(() => hidePreview, []);
  useEffect(hidePreview, [pathname]);
  const previewNote = preview && tabs.includes(preview.path) ? notes?.find((n) => noteHref(n.id) === preview.path) : undefined;
  const lastHome = useRef(HOME);
  if (home) lastHome.current = pathname;
  const [homeTitle, homeIcon]: [string, IconName] = pathname.startsWith('/handbuch') ? ['Handbuch', 'sparkle'] : pathname.startsWith('/einstellungen') ? ['Einstellungen', 'gear'] : (views[pathname] ?? ['Mitschrift', 'file']);

  const byPath = new Map(notes?.map((n) => [noteHref(n.id), n]));

  function close(path: string) {
    const next = closeTab(path, pathname, lastHome.current);
    if (next) navigate(next);
  }

  async function addTab(content = '') {
    const note = await createNote(content ? { content } : undefined);
    navigate(openInNewTab(noteHref(note.id), pathname));
  }

  return (
    <header className="topbar" data-tauri-drag-region>
      {/* Offen sitzt der Umschalter in der Seitenleiste selbst; hier nur, um sie wieder zu holen. */}
      {!sidebarOpen && (
        <span className="split-btn">
          <button type="button" className="icon-btn topbar-toggle" onClick={toggleSidebar} aria-label="Seitenleiste einblenden" title="Seitenleiste einblenden">
            <Icon name="menu" />
          </button>
          <SidebarMenu />
        </span>
      )}
      <div ref={barRef} className="tab-bar" role="tablist" aria-label="Offene Tabs" data-tauri-drag-region>
        <span ref={pillRef} className="tab-pill" aria-hidden="true" />
        {/* Home: ausgeschrieben, solange man dort ist – neben einem Dokument nur das Haus. */}
        <div className={`tab tab-home${home ? ' is-active' : ''}`} role="presentation">
          <button type="button" role="tab" aria-selected={home} className="tab-title" aria-label={home ? homeTitle : 'Home'} title={home ? homeTitle : 'Home'} onClick={() => navigate(lastHome.current)}>
            <Icon name={home ? homeIcon : 'home'} />
            <AnimatePresence initial={false}>
              {home && (
                <motion.span className="tab-home-label" initial={{ width: 0, opacity: 0, marginLeft: 0 }} animate={{ width: 'auto', opacity: 1, marginLeft: 7 }} exit={{ width: 0, opacity: 0, marginLeft: 0 }} transition={ease}>
                  {homeTitle}
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </div>
        <AnimatePresence initial={false}>
        {tabs.map((path, i) => {
          const doc = byPath.get(path);
          const name = doc?.title || 'Ohne Titel';
          return (
            <motion.div
              key={keys[i]}
              className={`tab${path === pathname ? ' is-active' : ''}`}
              role="presentation"
              onPointerEnter={(e) => e.pointerType === 'mouse' && showPreview(path, e.currentTarget)}
              onPointerLeave={hidePreview}
              onPointerDown={hidePreview}
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 'auto', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={ease}
            >
              <button
                type="button"
                role="tab"
                aria-selected={path === pathname}
                className="tab-title"
                onClick={() => navigate(path)}
                onAuxClick={(e) => {
                  if (e.button !== 1) return;
                  e.preventDefault();
                  close(path);
                }}
              >
                <Icon name={split && path === noteHref(split) ? 'compare' : doc ? noteIcon(doc) : 'note'} />
                <span>{name}</span>
              </button>
              <button type="button" className="tab-close" aria-label={`Tab „${name}“ schließen`} onClick={() => close(path)}>
                <Icon name="x" />
              </button>
            </motion.div>
          );
        })}
        </AnimatePresence>
        <button type="button" className="tab-add" aria-label="Neuer Tab mit neuem Dokument" title="Neues Dokument in neuem Tab" onClick={() => void addTab()} onContextMenu={(e) => showContextMenu(e, NEW_KINDS.map((k) => ({ label: k.label, action: () => void addTab(k.content()) })))}>
          <Icon name="plus" />
        </button>
      </div>
      {isDoc(pathname) && note && (
        <div className="topbar-actions">
          {Math.round(zoom * 100) !== 100 && (
            <button type="button" className="zoom-badge" onClick={resetZoom} title={`Originalgröße (${formatShortcut('⌘0')})`} aria-label={`Zoom ${Math.round(zoom * 100)} %, zurücksetzen`}>
              {Math.round(zoom * 100)} %
            </button>
          )}
          <ShareButton noteId={note.note.id} />
          <span className="split-btn">
            <button type="button" className="icon-btn" onClick={() => note.present()} aria-label="Präsentieren" title={`Präsentieren (${formatShortcut('⌥⌘P')})`}>
              <Icon name="present" />
            </button>
            {note.kind !== 'text' && <PresentMenu note={note} />}
          </span>
          <button
            type="button"
            className={`icon-btn${split ? ' active' : ''}`}
            onClick={(e) => (split ? setSplit(null) : note.pickSplit(e.currentTarget))}
            aria-label={split ? 'Geteilte Ansicht schließen' : 'Geteilte Ansicht: zweite Notiz rechts öffnen'}
            title={split ? 'Geteilte Ansicht schließen' : 'Zweite Notiz rechts öffnen'}
          >
            <Icon name="compare" />
          </button>
          {!note.learning && !split && (
            <span className="split-btn">
              <button
                type="button"
                className={`icon-btn${note.panelOpen ? ' active' : ''}`}
                onClick={note.togglePanel}
                aria-label={note.kind !== 'text' ? (note.panelOpen ? 'Informationen ausblenden' : 'Informationen einblenden') : note.panelOpen ? 'Block-Leiste ausblenden' : 'Block-Leiste einblenden'}
                title={note.kind !== 'text' ? 'Informationen' : 'Blöcke & Format'}
              >
                <Icon name="sidebar" />
              </button>
              {note.kind === 'text' && <PanelMenu note={note} />}
            </span>
          )}
        </div>
      )}
      {preview &&
        previewNote &&
        createPortal(
          <motion.div className="tab-preview" style={{ left: preview.left, top: preview.top }} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
            <NotePreview note={previewNote} tags={tags ?? []} fit="fixed" />
          </motion.div>,
          document.body,
        )}
    </header>
  );
}

/** Teilen, Exportieren, Transferieren: öffnet das Popover der Notizseite an diesem Knopf. */
function ShareButton({ noteId }: { noteId: string }) {
  const share = useItemShare(noteId);
  const shared = !!(share.own || share.via);
  return (
    <button type="button" className="share-btn" onClick={(e) => requestShare(noteId, e.currentTarget)} title="Teilen, exportieren, transferieren" aria-haspopup="dialog">
      <Icon name={shared ? 'group' : 'link'} /> {shared ? 'Geteilt' : 'Teilen'}
    </button>
  );
}
