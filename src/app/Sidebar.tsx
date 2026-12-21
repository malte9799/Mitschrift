import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { NEW_KINDS, noteIcon, noteKind, noteSnippet } from './noteKind';
import { builtinTemplates, userTemplates } from './templates';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { useTags } from '@/hooks/useTags';
import type { Note, NotePatch } from '@/storage';
import { createNote, deleteNote, moveNote, trashMessage } from './actions';
import { NOTE_DRAG_TYPE } from '@/editor/NoteLink';
import { ancestorsOf, canMoveUnder, childrenMap, noteHref } from './noteLinks';
import { confirmDialog } from '@/ui/Dialog';
import { formatShortcut } from '@/ui/shortcut';
import { cleanupDrafts } from './draftNotes';
import { ensureDailyNote } from './dailyNote';
import { planFor } from '@/learn/plan';
import { useEvents } from './eventStore';
import { openInNewTab, setSplit } from './tabs';
import { SidebarMenu } from './ShellMenus';
import { useShellView } from './shellView';
import { useActiveNote } from './activeNote';
import { OutlineTab } from '@/editor/OutlineTab';
import { loadLearnPrefs, studyStats, useReviews } from '@/learn/store';
import { removeSavedSearch, useSavedSearches } from '@/search/saved';
import { TagManager } from './TagManager';
import { InstallButton } from './InstallButton';
import { VaultSwitcher, useCurrentVault } from './VaultSwitcher';
import { CloudBadge } from './CloudBadge';
import { builtinStorageName, isTauri } from '@/platform';
import { SettingsSideNav } from './SettingsSideNav';
import { SIDE_OVERLAY_QUERY, isSettingsPath, settingsPath, settingsReturn } from './settingsNav';
import { useMedia } from '@/hooks/useMedia';
import { noteMenu, notesMenu } from './noteMenu';
import { useFolderDefs, useFolders } from '@/hooks/useFolders';
import { folderHref, folderLabel, folderLevels, folderName, folderOf, isInFolder, parentFolder } from './folders';
import { deleteFolder, moveFolder, moveNoteToFolder } from './folderActions';
import { openFolderDialog } from './folderDialogStore';
import { FolderIcon } from './FolderIcon';
import { ReportButton } from './ReportDialog';
import { CTX_SEP, showContextMenu, type CtxEntry } from '@/ui/contextMenu';
import { useKeyState, useSession } from '@/account';
import { useSharedWithMe } from '@/sync/sharing';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  /** Bewusstes Ein-/Ausblenden (wird gemerkt, anders als das Schließen auf schmalen Fenstern). */
  onToggle: () => void;
}

const TAG_FILTER_KEY = 'mitschrift-tag-filter';
const TREE_OPEN_KEY = 'mitschrift-tree-open';
const SHOWN_STEP = 300;
/** Schlüssel eines Ordners in `openIds` und als Ablageziel; ohne Pfad: „Unsortiert“. */
const folderKey = (path: string | null) => `ordner:${path ?? ''}`;
/** „Unsortiert“ ist von Haus aus offen, gemerkt wird das Zuklappen – sonst wirkte die Leiste beim ersten Mal leer. */
const UNSORTED_CLOSED = 'unsortiert:zu';

function loadOpen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(TREE_OPEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function relativeDate(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
}

/** Linke Leiste: neue Notiz, Bereiche, gespeicherte Suchen, Favoriten und alle Notizen. Gesucht wird in „Alle Dokumente“ (⌘F). */

/* Zeilen wachsen/schrumpfen in der Höhe. Kommt eine Zeile hinzu und verschwindet
   gleichzeitig eine andere (z. B. Notiz in einen Ordner verschoben), laufen beide
   mit gleicher Dauer und Kurve: die Summe ihrer Höhen bleibt konstant, die übrigen
   Zeilen bleiben stehen. marginBottom -1px hebt den 1px-`gap` der Liste auf,
   solange die Zeile zugeklappt ist. */
const ROW_HIDDEN = { opacity: 0, height: 0, marginBottom: -1, overflow: 'hidden' } as const;
const ROW_SHOWN = { opacity: 1, height: 'auto', marginBottom: 0, transitionEnd: { overflow: 'visible' } } as const;
const ROW_TRANSITION = { duration: 0.18, ease: 'easeInOut' } as const;

export function Sidebar({ open, onClose, onToggle }: SidebarProps) {
  const notes = useNotes();
  const tags = useTags();
  const [templateMenu, setTemplateMenu] = useState<HTMLElement | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TAG_FILTER_KEY);
    } catch {
      return null;
    }
  });
  const tagById = useMemo(() => new Map((tags ?? []).map((t) => [t.id, t])), [tags]);
  // Gelöschtes Tag als Filter ignorieren.
  const activeFilter = tagFilter && tagById.has(tagFilter) ? tagFilter : null;

  const activeTag = activeFilter ? tagById.get(activeFilter) : undefined;
  const [tagMenu, setTagMenu] = useState<HTMLElement | null>(null);
  const [manageTags, setManageTags] = useState(false);
  const { left, docs, hidden: hiddenItems } = useShellView();
  const openEditor = useActiveNote()?.editor;

  function setFilter(next: string | null) {
    setTagFilter(next);
    try {
      if (next) localStorage.setItem(TAG_FILTER_KEY, next);
      else localStorage.removeItem(TAG_FILTER_KEY);
    } catch {
      /* ignorieren */
    }
  }
  const navigate = useNavigate();
  const location = useLocation();
  const vault = useCurrentVault();
  // Am Desktop schiebt sich die Leiste in den Einstellungen waagerecht zu deren Bereichen.
  const overlay = useMedia(SIDE_OVERLAY_QUERY);
  const inSettings = !overlay && isSettingsPath(location.pathname);
  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => {
    asideRef.current?.scrollTo({ top: 0 });
  }, [inSettings]);
  const [openIds, setOpenIds] = useState(loadOpen);
  const [dragId, setDragId] = useState<string | null>(null);
  /** Mehrfachauswahl: ⌘/Strg-Klick nimmt Notizen dazu, ⇧-Klick einen Bereich. Gezogen wird dann alles zusammen. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  /** Ausgangspunkt für ⇧-Klick. */
  const anchorRef = useRef<string | null>(null);
  const listRef = useRef<HTMLElement>(null);
  /** Pfad des Ordners, der gerade gezogen wird. */
  const [dragFolder, setDragFolder] = useState<string | null>(null);
  /** Ablageziel beim Ziehen: Notiz-ID, `folderKey` oder `root` für die oberste Ebene. */
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  function setOpen(id: string, open: boolean) {
    setOpenIds((prev) => {
      if (prev.has(id) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      try {
        localStorage.setItem(TREE_OPEN_KEY, JSON.stringify([...next]));
      } catch {
        /* ignorieren */
      }
      return next;
    });
  }

  // Eltern der geöffneten Notiz aufklappen, damit sie im Baum sichtbar ist.
  const activeId = location.pathname.match(/^\/n\/([^/]+)/)?.[1] ?? null;
  useEffect(() => {
    if (!notes || !activeId) return;
    for (const a of ancestorsOf(activeId, notes)) setOpen(a.id, true);
  }, [activeId, notes]);

  // Escape hebt die Auswahl auf.
  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(new Set());
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  /** Sichtbare Notizen in der Reihenfolge der Seitenleiste (für ⇧-Klick). */
  function visibleIds(): string[] {
    const els = listRef.current?.querySelectorAll<HTMLElement>('[data-note-id]') ?? [];
    return [...new Set([...els].map((el) => el.dataset.noteId!))];
  }

  function selectClick(e: React.MouseEvent, id: string) {
    // Ohne Auswahl zählt die geöffnete Notiz als ausgewählt – wie im Finder.
    const base = selected.size === 0 && activeId && activeId !== id ? new Set([activeId]) : new Set(selected);
    if (e.shiftKey) {
      const ids = visibleIds();
      const from = ids.indexOf(anchorRef.current ?? activeId ?? id);
      const to = ids.indexOf(id);
      if (from >= 0 && to >= 0) {
        for (const x of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) base.add(x);
      } else base.add(id);
    } else {
      if (base.has(id)) base.delete(id);
      else base.add(id);
      anchorRef.current = id;
    }
    setSelected(base);
  }

  const folders = useFolders();
  const folderDefs = useFolderDefs();
  // Ebenso den Ordner – aber nur beim Öffnen der Notiz, damit er sich beim Schreiben zuklappen lässt. Zieht die Notiz
  // über das Menü in einen zugeklappten Ordner um, bleibt er zu (beim Ziehen klappt ihn `drop`/`dropInFolder` auf).
  const activeNote = activeId ? notes?.find((n) => n.id === activeId) : undefined;
  const activeFolder = activeNote && notes ? folderOf(activeNote, notes) : undefined;
  const revealedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!activeId) revealedFor.current = null;
    if (!activeId || activeFolder === undefined || revealedFor.current === activeId) return;
    revealedFor.current = activeId;
    if (activeFolder === null) setOpen(UNSORTED_CLOSED, false);
    else for (const f of folderLevels(activeFolder)) setOpen(folderKey(f), true);
  }, [activeId, activeFolder]);

  const children = useMemo(() => childrenMap(notes ?? []), [notes]);

  // Unberührte „Neue Notiz“-Entwürfe der letzten Sitzung wegräumen.
  useEffect(cleanupDrafts, []);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of notes ?? []) for (const id of n.tags) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [notes]);

  function go(path: string) {
    navigate(path);
    if (window.innerWidth <= 860) onClose();
  }

  // Fällige Karten (für die Anzeige am Eintrag „Lernen“).
  const reviews = useReviews();
  const events = useEvents();
  const learnDue = useMemo(() => {
    if (!notes || !reviews) return 0;
    const { summary } = planFor(notes, notes, reviews, events ?? [], loadLearnPrefs(), studyStats(), Date.now());
    return summary.due.length + summary.fresh.length;
  }, [notes, reviews, events]);

  // „Mit mir geteilt“: nur mit Konto und entsperrten Schlüsseln; der Zähler zeigt neue Einladungen.
  const { user: me } = useSession();
  const keyState = useKeyState();
  const sharedOn = !!me && keyState === 'ready';
  const shared = useSharedWithMe(sharedOn);

  const saved = useSavedSearches();
  const savedActive = location.pathname === '/' ? new URLSearchParams(location.search).get('q') : null;
  const filtered = useMemo(() => {
    if (!notes) return [];
    return activeFilter ? notes.filter((n) => n.tags.includes(activeFilter)) : notes;
  }, [notes, activeFilter]);

  const starred = filtered.filter((n) => n.starred);
  const rest = filtered.filter((n) => !n.starred);
  // Ohne Filter als Baum (Unterseiten eingerückt), sonst als flache Liste.
  const asTree = !activeFilter;
  const asFolders = asTree && docs === 'folders';
  const roots = children.get(null) ?? [];
  // Bei Zehntausenden Notizen (großer Vault) nur einen Ausschnitt zeichnen – sonst friert die Leiste ein. Suche und Filter sehen weiter alle.
  const [shown, setShown] = useState(SHOWN_STEP);
  useEffect(() => setShown(SHOWN_STEP), [activeFilter]);
  const list = asTree ? roots : rest;
  const hidden = asFolders ? 0 : Math.max(0, list.length - shown);
  const moreButton = (count: number) =>
    count > 0 && (
      <button type="button" className="side-more" onClick={() => setShown((n) => n + SHOWN_STEP)}>
        {Math.min(count, SHOWN_STEP).toLocaleString('de-DE')} weitere anzeigen ({count.toLocaleString('de-DE')} ausgeblendet – oder oben suchen)
      </button>
    );

  /** Notizen der obersten Ebene je Ordner (`null` = Unsortiert) und Unterordner je Ordner. */
  const byFolder = useMemo(() => {
    const m = new Map<string | null, Note[]>();
    for (const n of roots) {
      const f = n.folder || null;
      const have = m.get(f);
      if (have) have.push(n);
      else m.set(f, [n]);
    }
    return m;
  }, [roots]);
  const subfolders = useMemo(() => {
    const m = new Map<string | null, string[]>();
    for (const f of folders) m.set(parentFolder(f), [...(m.get(parentFolder(f)) ?? []), f]);
    return m;
  }, [folders]);
  /** Dokumente im Ordner samt Unterordnern (ohne Unterseiten). */
  const folderCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const [f, l] of byFolder) if (f) for (const level of folderLevels(f)) m.set(level, (m.get(level) ?? 0) + l.length);
    return m;
  }, [byFolder]);

  async function onCreate(init: NotePatch = {}) {
    // Neue Notiz bekommt direkt das gefilterte Tag (eine Vorlage mit eigenen Tags behält ihre).
    const note = await createNote({ ...(activeFilter ? { tags: [activeFilter] } : {}), ...init });
    navigate(`/n/${note.id}`);
    if (window.innerWidth <= 860) onClose();
  }

  async function onCreateChild(parent: Note) {
    const note = await createNote({ parentId: parent.id, tags: parent.tags });
    setOpen(parent.id, true);
    navigate(noteHref(note.id));
    if (window.innerWidth <= 860) onClose();
  }

  async function onDelete(n: Note) {
    const hasChildren = (children.get(n.id)?.length ?? 0) > 0;
    if (!(await confirmDialog(trashMessage(n.title, hasChildren), { confirmLabel: 'In den Papierkorb' }))) return;
    await deleteNote(n.id);
    if (location.pathname === `/n/${n.id}`) navigate('/');
  }

  /** Alles, was gerade gezogen wird: die Auswahl, wenn die gezogene Notiz dazugehört – ohne Unterseiten, deren Eltern mitwandern. */
  const dragIds = useMemo(() => {
    if (!dragId) return [];
    if (!selected.has(dragId) || !notes) return [dragId];
    const ids = notes.filter((n) => selected.has(n.id)).map((n) => n.id);
    return ids.filter((id) => !ancestorsOf(id, notes).some((a) => selected.has(a.id)));
  }, [dragId, selected, notes]);

  /** Darf das Gezogene in diesen Ordner (`null` = Unsortiert bzw. für Ordner die oberste Ebene)? */
  function canDropInFolder(target: string | null): boolean {
    if (dragFolder !== null) return (target === null || !isInFolder(target, dragFolder)) && parentFolder(dragFolder) !== target;
    return dragIds.some((id) => {
      const n = notes?.find((x) => x.id === id);
      return !!n && (!!n.parentId || (n.folder || null) !== target);
    });
  }

  function dragOverFolder(e: React.DragEvent, target: string | null, key = folderKey(target)) {
    if (!dragId && dragFolder === null) return;
    e.stopPropagation();
    if (!canDropInFolder(target)) return setDropTarget(null);
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTarget(key);
  }

  function dropInFolder(e: React.DragEvent, target: string | null) {
    e.preventDefault();
    e.stopPropagation();
    const ok = canDropInFolder(target);
    const [ids, folder] = [dragIds, dragFolder];
    setDragId(null);
    setDragFolder(null);
    setDropTarget(null);
    if (!ok) return;
    if (folder !== null) void moveFolder(folder, target);
    else void (async () => {
      for (const id of ids) await moveNoteToFolder(id, target);
    })();
    if (target !== null) setOpen(folderKey(target), true);
  }

  const canDrop = (target: string | null) =>
    !!notes && dragIds.length > 0 && dragIds.every((id) => id !== target && canMoveUnder(id, target, notes));

  function dragOver(e: React.DragEvent, target: string | null) {
    if (!dragId) return;
    // Auch ungültige Ziele (sich selbst, eigene Unterseiten) nicht an die Liste durchreichen – dort hieße es „oberste Ebene“.
    e.stopPropagation();
    if (!canDrop(target)) {
      setDropTarget(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropTarget(target ?? 'root');
  }

  async function drop(e: React.DragEvent, target: string | null) {
    e.preventDefault();
    e.stopPropagation();
    const ids = dragIds;
    const ok = canDrop(target);
    setDragId(null);
    setDropTarget(null);
    if (!ok || !notes) return;
    let moved = false;
    for (const id of ids) moved = (await moveNote(id, target, notes)) || moved;
    if (moved && target) setOpen(target, true);
  }

  /**
   * Wohin ein Drop auf eine Notiz-Zeile geht: die Mitte macht das Gezogene zur Unterseite,
   * der obere und untere Rand legt es daneben – also zum selben Elternteil bzw. in denselben Ordner.
   * So erreicht man einen Ordner auch, wenn dessen Kopfzeile gerade nicht zu sehen ist.
   */
  function rowTarget(e: React.DragEvent, n: Note, depth: number | null): { folder: string | null } | { note: string | null } {
    if (depth === null) return { note: n.id };
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (y > 0.25 && y < 0.75) return { note: n.id };
    if (n.parentId) return { note: n.parentId };
    return asFolders ? { folder: n.folder || null } : { note: null };
  }

  function rowDragOver(e: React.DragEvent, n: Note, depth: number | null) {
    if (!dragId) return;
    const t = rowTarget(e, n, depth);
    if ('folder' in t) dragOverFolder(e, t.folder);
    else dragOver(e, t.note);
  }

  function rowDrop(e: React.DragEvent, n: Note, depth: number | null) {
    if (!dragId) return; // z. B. ein gezogener Ordner: den nimmt die Ordnerliste darunter an.
    const t = rowTarget(e, n, depth);
    if ('folder' in t) dropInFolder(e, t.folder);
    else void drop(e, t.note);
  }

  /** Rechtsklick: auf eine ausgewählte Notiz gilt das Menü der ganzen Auswahl, sonst nur dieser Notiz. */
  function rowMenu(e: React.MouseEvent, n: Note) {
    const picked = selected.has(n.id) ? (notes ?? []).filter((x) => selected.has(x.id)) : [];
    if (picked.length > 1) return showContextMenu(e, notesMenu(picked, { navigate, notes: notes ?? [], folders, onTrashed: () => setSelected(new Set()) }));
    if (!selected.has(n.id)) setSelected(new Set());
    showContextMenu(e, noteMenu(n, { navigate, notes, folders, addChild: () => void onCreateChild(n), remove: () => void onDelete(n) }));
  }

  const renderItem = (n: Note, depth: number | null = null) => {
    const kids = depth === null ? [] : children.get(n.id) ?? [];
    const isOpen = kids.length > 0 && openIds.has(n.id);
    return (
      <motion.li
        key={n.id}
        layout="position"
        initial={ROW_HIDDEN}
        animate={ROW_SHOWN}
        exit={ROW_HIDDEN}
        transition={ROW_TRANSITION}
        className={depth === null ? undefined : `side-tree-item${isOpen && dropTarget === n.id ? ' is-drop-area' : ''}`}
        style={depth === null ? undefined : ({ '--depth': depth } as React.CSSProperties)}
      >
        <div
          data-note-id={n.id}
          className={`side-row${dropTarget === n.id ? ' is-drop' : ''}${dragIds.includes(n.id) ? ' is-dragging' : ''}${selected.has(n.id) ? ' is-selected' : ''}`}
          onContextMenu={(e) => rowMenu(e, n)}
          onDragOver={(e) => rowDragOver(e, n, depth)}
          onDragLeave={() => setDropTarget((t) => (t === n.id ? null : t))}
          onDrop={(e) => rowDrop(e, n, depth)}
        >
          {depth !== null && kids.length > 0 && (
            <button
              type="button"
              className={`side-twisty${isOpen ? ' is-open' : ''}`}
              aria-label={isOpen ? 'Unterseiten einklappen' : 'Unterseiten ausklappen'}
              aria-expanded={isOpen}
              onClick={() => setOpen(n.id, !isOpen)}
            >
              <Icon name="chevron" />
            </button>
          )}
          <NavLink
            to={noteHref(n.id)}
            className="side-note"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('text/uri-list', window.location.origin + noteHref(n.id));
              e.dataTransfer.setData('text/plain', `[${n.title || 'Ohne Titel'}](${noteHref(n.id)})`);
              e.dataTransfer.setData(NOTE_DRAG_TYPE, JSON.stringify({ id: n.id, title: n.title }));
              e.dataTransfer.effectAllowed = 'copyMove';
              // Wer eine nicht ausgewählte Notiz zieht, zieht nur diese.
              if (!selected.has(n.id)) setSelected(new Set());
              setDragId(n.id);
            }}
            onDragEnd={() => {
              setDragId(null);
              setDropTarget(null);
            }}
            onClick={(e) => {
              // ⌘/Strg-Klick: auswählen; ⇧-Klick: Bereich auswählen; ⌥-Klick: rechts daneben (geteilte Ansicht).
              if (e.metaKey || e.ctrlKey || e.shiftKey) {
                e.preventDefault();
                selectClick(e, n.id);
                return;
              }
              setSelected(new Set());
              anchorRef.current = n.id;
              if (e.altKey) {
                e.preventDefault();
                setSplit(n.id);
              }
              if (window.innerWidth <= 860) onClose();
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.preventDefault();
              navigate(openInNewTab(noteHref(n.id), location.pathname));
            }}
            title="⌘-Klick: auswählen · ⇧-Klick: Bereich · Mausrad-Klick: neuer Tab · ⌥-Klick: rechts daneben"
          >
            <span className="side-note-title">
              {n.starred && <Icon name="star" className="side-star" />}
              {noteKind(n) !== 'text' && <Icon name={noteIcon(n)} className="side-kind" />}
              {n.title || 'Ohne Titel'}
            </span>
            <span className="side-note-sub">
              {n.tags.some((id) => tagById.has(id)) && (
                <span className="side-note-tags">
                  {n.tags.map((id) => {
                    const t = tagById.get(id);
                    return t && <span key={id} className="tag-dot" data-color={t.color} title={t.name} />;
                  })}
                </span>
              )}
              <span>{relativeDate(n.updatedAt)}</span>
              <span className="side-note-preview">{noteSnippet(n, 160)}</span>
            </span>
          </NavLink>
          <span className="side-note-actions">
            <button type="button" aria-label="Unterseite hinzufügen" title="Unterseite hinzufügen" onClick={() => onCreateChild(n)}>
              <Icon name="plus" />
            </button>
            <button type="button" className="is-danger" aria-label="Notiz löschen" title="Löschen" onClick={() => onDelete(n)}>
              <Icon name="trash" />
            </button>
          </span>
        </div>
        {isOpen && depth !== null && (
          <ul>
            <AnimatePresence initial={false}>{kids.map((k) => renderItem(k, depth + 1))}</AnimatePresence>
          </ul>
        )}
      </motion.li>
    );
  };

  const newEntries = (path: string | null): CtxEntry[] => NEW_KINDS.map((k) => ({ label: k.label, action: () => void onCreateIn(path, k.content()) }));

  const folderEntries = (path: string): CtxEntry[] => [
    ...newEntries(path),
    { label: 'Neuer Unterordner …', action: () => openFolderDialog({ parent: path }) },
    { label: 'In der Übersicht zeigen', action: () => go(folderHref(path)) },
    CTX_SEP,
    { label: 'Bearbeiten …', action: () => openFolderDialog({ path }) },
    {
      label: 'Verschieben nach',
      submenu: [
        { label: 'Oberste Ebene', checked: parentFolder(path) === null, action: () => void moveFolder(path, null) },
        ...folders.filter((f) => !isInFolder(f, path)).map((f) => ({ label: folderLabel(f), checked: parentFolder(path) === f, action: () => void moveFolder(path, f) })),
      ],
    },
    CTX_SEP,
    { label: 'Ordner löschen …', danger: true, action: () => void deleteFolder(path) },
  ];

  async function onCreateIn(folder: string | null, content = '') {
    if (folder) setOpen(folderKey(folder), true);
    await onCreate({ folder, ...(content ? { content } : {}) });
  }

  /** Ein Ordner mit Unterordnern und Dokumenten; `null` ist der feste Ordner „Unsortiert“. */
  const renderFolder = (path: string | null, depth: number): JSX.Element => {
    const key = folderKey(path);
    const def = path ? folderDefs.get(path) : undefined;
    const isOpen = path ? openIds.has(key) : !openIds.has(UNSORTED_CLOSED);
    const toggle = () => (path ? setOpen(key, !isOpen) : setOpen(UNSORTED_CLOSED, isOpen));
    const name = path ? folderName(path) : 'Unsortiert';
    const subs = path ? (subfolders.get(path) ?? []) : [];
    const docsHere = byFolder.get(path) ?? [];
    const count = path ? (folderCounts.get(path) ?? 0) : docsHere.length;
    return (
      <li key={key} className={`side-tree-item${isOpen && dropTarget === key ? ' is-drop-area' : ''}`} style={{ '--depth': depth } as React.CSSProperties}>
        <div
          className={`side-row side-folder-row${dropTarget === key ? ' is-drop' : ''}${path && dragFolder === path ? ' is-dragging' : ''}`}
          onContextMenu={(e) => showContextMenu(e, path ? folderEntries(path) : newEntries(null))}
          // Einen Ordner auf „Unsortiert“ zu ziehen, ergibt nichts.
          onDragOver={(e) => (path || dragId ? dragOverFolder(e, path) : e.stopPropagation())}
          onDragLeave={() => setDropTarget((t) => (t === key ? null : t))}
          onDrop={(e) => dropInFolder(e, path)}
        >
          <button
            type="button"
            className="side-folder"
            aria-expanded={isOpen}
            title={def?.description || undefined}
            draggable={!!path}
            onDragStart={(e) => {
              if (!path) return;
              e.dataTransfer.setData('text/plain', name);
              e.dataTransfer.effectAllowed = 'move';
              setDragFolder(path);
            }}
            onDragEnd={() => {
              setDragFolder(null);
              setDropTarget(null);
            }}
            onClick={toggle}
          >
            <Icon name="chevron" className={`side-folder-caret${isOpen ? ' is-open' : ''}`} />
            <FolderIcon def={path ? def : { icon: 'Inbox' }} />
            <span className="side-folder-name">{name}</span>
            {count > 0 && <span className="side-folder-count">{count}</span>}
          </button>
          <span className="side-note-actions">
            <button type="button" aria-label={`Neues Dokument in „${name}“`} title="Neues Dokument" onClick={() => void onCreateIn(path)}>
              <Icon name="plus" />
            </button>
            {path && (
              <button type="button" aria-label={`Optionen für „${name}“`} title="Optionen" aria-haspopup="menu" onClick={(e) => showContextMenu(e, folderEntries(path))}>
                <Icon name="more" />
              </button>
            )}
          </span>
        </div>
        {isOpen && (
          <ul
            // Auch die Fläche zwischen den Einträgen eines Ordners nimmt Drops für diesen Ordner an.
            onDragOver={(e) => (path || dragId ? dragOverFolder(e, path) : e.stopPropagation())}
            onDrop={(e) => dropInFolder(e, path)}
          >
            {subs.map((f) => renderFolder(f, depth + 1))}
            <AnimatePresence initial={false}>{docsHere.slice(0, shown).map((n) => renderItem(n, depth + 1))}</AnimatePresence>
            {docsHere.length > shown && <li>{moreButton(docsHere.length - shown)}</li>}
            {subs.length + docsHere.length === 0 && <li className="side-folder-empty">Noch keine Dokumente</li>}
          </ul>
        )}
      </li>
    );
  };

  /** Eine Zeile im Menü; `extra` ist ein zweiter Knopf, der beim Überfahren erscheint. */
  const item = (
    label: string,
    icon: Parameters<typeof Icon>[0]['name'],
    active: boolean,
    onClick: () => void,
    extra?: { label: string; icon: Parameters<typeof Icon>[0]['name']; onClick: (el: HTMLElement) => void; expanded?: boolean },
  ) => (
    <div className="side-item">
      <button type="button" className={`side-ico${active ? ' active' : ''}`} onClick={onClick}>
        <Icon name={icon} />
        <span className="side-ico-label">{label}</span>
      </button>
      {extra && (
        <button type="button" className="side-item-extra" aria-label={extra.label} title={extra.label} aria-expanded={extra.expanded} onClick={(e) => extra.onClick(e.currentTarget)}>
          <Icon name={extra.icon} />
        </button>
      )}
    </div>
  );

  return (
    <>
      <AnimatePresence>
        {open && <motion.div className="side-backdrop" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />}
      </AnimatePresence>
      <aside
        ref={asideRef}
        className={`side${open ? ' is-open' : ''}`}
        aria-label="Notizen"
        aria-hidden={!open}
      >
        <div className="side-top">
          <div className="side-head" data-tauri-drag-region>
            <button
              type="button"
              className="side-brand"
              onClick={() => go(isSettingsPath(location.pathname) ? settingsReturn() : settingsPath())}
              title={`${vault.name} – Einstellungen (${formatShortcut('⌘,')})`}
            >
              {vault.image ? <img className="side-vault-img" src={vault.image} alt="" /> : <span className="side-logo" aria-hidden="true" />}
              <span className="side-brand-name">{vault.name}</span>
              {/* Ordner ist der Normalfall (ohne Symbol); App-Speicher und Cloud werden angezeigt. */}
              {vault.synced ? (
                <CloudBadge live className="side-brand-kind" />
              ) : (
                vault.kind === 'app' && (
                  <span className="side-brand-kind" title={builtinStorageName} role="img" aria-label={builtinStorageName}>
                    <Icon name="laptop" />
                  </span>
                )
              )}
            </button>
            <span className="side-head-actions">
              <span className="split-btn">
                <button type="button" className="icon-btn" onClick={onToggle} aria-label="Seitenleiste ausblenden" title="Seitenleiste ausblenden">
                  <Icon name="menu" />
                </button>
                <SidebarMenu />
              </span>
            </span>
          </div>

        </div>

        <div className={`side-slide${inSettings ? ' is-settings' : ''}`}>
        <div className="side-panel side-panel-main" {...inert(inSettings)}>
        <div className="side-menu" role="navigation" aria-label="Bereiche">
          {item('Neues Dokument', 'plus', false, () => void onCreate(), {
            label: 'Präsentation, Handschrift oder Vorlage',
            icon: 'chevron',
            expanded: !!templateMenu,
            onClick: (el) => setTemplateMenu(templateMenu ? null : el),
          })}
          {item('Alle Dokumente', 'file', location.pathname === '/', () => go('/'), { label: 'Graph-Ansicht', icon: 'graph', onClick: () => go('/graph') })}
          {!hiddenItems.includes('/aufgaben') && item('Aufgaben', 'checkbox', location.pathname === '/aufgaben', () => go('/aufgaben'))}
          {!hiddenItems.includes('/kalender') &&
            item('Kalender', 'calendar', location.pathname === '/kalender', () => go('/kalender'), {
              label: 'Heutige Notiz öffnen',
              icon: 'sun',
              onClick: () => void ensureDailyNote().then((n) => go(`/n/${n.id}`)),
            })}
          {!hiddenItems.includes('/lernen') && item(learnDue ? `Lernen · ${learnDue} fällig` : 'Lernen', 'cards', location.pathname === '/lernen', () => go('/lernen'))}
          {!hiddenItems.includes('/glossar') && item('Glossar', 'book', location.pathname === '/glossar', () => go('/glossar'))}
          {(isTauri || import.meta.env.DEV) && !hiddenItems.includes('/verbinden') && item('Verbinden', 'link', location.pathname === '/verbinden', () => go('/verbinden'))}
          {sharedOn && shared.items.length > 0 && item(shared.unseen ? `Mit mir geteilt · ${shared.unseen} neu` : 'Mit mir geteilt', 'group', location.pathname.startsWith('/geteilt'), () => go('/geteilt'))}
          {!hiddenItems.includes('/handbuch') && item('Handbuch', 'sparkle', location.pathname.startsWith('/handbuch'), () => go('/handbuch'))}
        </div>
        <div className="side-sep" />

        {templateMenu && (
          <Popover anchor={templateMenu} onClose={() => setTemplateMenu(null)} className="side-tpl-pop">
            <div className="b-pop-list">
              {NEW_KINDS.map((k) => (
                <button
                  key={k.kind}
                  type="button"
                  className="b-pop-item"
                  onClick={() => {
                    setTemplateMenu(null);
                    void onCreate(k.content() ? { content: k.content() } : {});
                  }}
                >
                  <Icon name={k.icon} className="b-pop-icon" />
                  <span className="side-tpl-text">
                    {k.label}
                    <small>{k.hint}</small>
                  </span>
                </button>
              ))}
              <hr className="b-pop-sep" />
              <p className="b-pop-label">Aus Vorlage</p>
              {[...builtinTemplates, ...userTemplates(notes ?? [])].map((t, i) => (
                <Fragment key={t.id}>
                  {i === builtinTemplates.length && <hr className="b-pop-sep" />}
                  <button
                    type="button"
                    className="b-pop-item"
                    onClick={() => {
                      setTemplateMenu(null);
                      void onCreate(t.init());
                    }}
                  >
                    <Icon name={t.icon} className="b-pop-icon" />
                    <span className="side-tpl-text">
                      {t.name}
                      <small>{t.hint}</small>
                    </span>
                  </button>
                </Fragment>
              ))}
              <p className="b-pop-empty">Eigene Vorlage: Notiz öffnen → Ablage → „Als Vorlage verwenden“.</p>
            </div>
          </Popover>
        )}

        {tagMenu && tags && (
          <Popover anchor={tagMenu} onClose={() => setTagMenu(null)} align="end" className="side-tag-pop">
            <div className="b-pop-list">
              <p className="b-pop-label">Nach Tag filtern</p>
              <button
                type="button"
                className={`b-pop-item${!activeFilter ? ' is-active' : ''}`}
                onClick={() => {
                  setTagMenu(null);
                  setFilter(null);
                }}
              >
                <Icon name="note" className="b-pop-icon" />
                Alle Notizen
                {!activeFilter && <Icon name="check" className="side-tag-check" />}
              </button>
              <hr className="b-pop-sep" />
              {tags.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`b-pop-item${activeFilter === t.id ? ' is-active' : ''}`}
                  onClick={() => {
                    setTagMenu(null);
                    setFilter(activeFilter === t.id ? null : t.id);
                  }}
                >
                  <span className="side-tag-dot-wrap">
                    <span className="tag-dot" data-color={t.color} />
                  </span>
                  {t.name}
                  <span className="side-tag-count">{counts.get(t.id) ?? 0}</span>
                  {activeFilter === t.id && <Icon name="check" className="side-tag-check" />}
                </button>
              ))}
              <hr className="b-pop-sep" />
              <button
                type="button"
                className="b-pop-item"
                onClick={() => {
                  setTagMenu(null);
                  setManageTags(true);
                }}
              >
                <Icon name="pencil" className="b-pop-icon" />
                Tags verwalten …
              </button>
            </div>
          </Popover>
        )}

        {manageTags && tags && <TagManager tags={tags} onClose={() => setManageTags(false)} />}

        {left === 'outline' && openEditor && location.pathname.startsWith('/n/') ? (
          <div className="side-outline">
            <OutlineTab editor={openEditor} />
          </div>
        ) : (
        <nav
          ref={listRef}
          className={`side-list${dropTarget === 'root' ? ' is-drop-root' : ''}`}
          // Freie Fläche: in der Ordner-Ansicht „Unsortiert“ bzw. oberste Ebene, sonst oberste Ebene.
          onDragOver={(e) => (asFolders ? dragOverFolder(e, null, 'root') : asTree && dragOver(e, null))}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null);
          }}
          onDrop={(e) => (asFolders ? dropInFolder(e, null) : drop(e, null))}
        >
          {saved.length > 0 && (
            <>
              <h3>Gespeicherte Suchen</h3>
              <ul className="side-saved">
                {saved.map((x) => (
                  <li key={x.id} className={x.query === savedActive ? 'is-active' : undefined}>
                    <button type="button" className="side-saved-btn" title={x.query} onClick={() => go(`/?q=${encodeURIComponent(x.query)}`)}>
                      <Icon name="search" />
                      <span>{x.name}</span>
                    </button>
                    <button type="button" className="side-saved-x" aria-label={`Suche „${x.name}“ löschen`} onClick={() => removeSavedSearch(x.id)}>
                      <Icon name="x" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {starred.length > 0 && (
            <>
              <h3>Favoriten</h3>
              <ul>
                <AnimatePresence initial={false}>{starred.map((n) => renderItem(n))}</AnimatePresence>
              </ul>
            </>
          )}
          <div className="side-list-head">
            <h3>{asFolders ? 'Ordner' : 'Dokumente'}</h3>
            {asFolders && (
              <button type="button" className="side-folder-new" aria-label="Neuer Ordner" title="Neuer Ordner" onClick={() => openFolderDialog({ parent: null })}>
                <Icon name="plus" />
              </button>
            )}
            {tags && tags.length > 0 && (
              <span className={`side-tag-filter${activeTag ? ' is-set' : ''}`} data-color={activeTag?.color}>
                <button
                  type="button"
                  className="side-tag-btn"
                  onClick={(e) => setTagMenu(tagMenu ? null : e.currentTarget)}
                  aria-haspopup="menu"
                  aria-expanded={!!tagMenu}
                  title="Nach Tag filtern"
                >
                  {activeTag ? <span className="tag-dot" data-color={activeTag.color} /> : <Icon name="hash" />}
                  <span className="side-tag-btn-label">{activeTag ? activeTag.name : 'Tags'}</span>
                  {!activeTag && <Icon name="chevron" className="side-tag-caret" />}
                </button>
                {activeTag && (
                  <button type="button" className="side-tag-clear" aria-label="Filter aufheben" title="Filter aufheben" onClick={() => setFilter(null)}>
                    <Icon name="x" />
                  </button>
                )}
              </span>
            )}
          </div>
          <ul className={asTree ? 'side-tree' : undefined}>
            {asFolders ? (
              <>
                {(subfolders.get(null) ?? []).map((f) => renderFolder(f, 0))}
                {renderFolder(null, 0)}
              </>
            ) : (
              <AnimatePresence initial={false}>{list.slice(0, shown).map((n) => (asTree ? renderItem(n, 0) : renderItem(n)))}</AnimatePresence>
            )}
          </ul>
          {moreButton(hidden)}
          {notes && !asFolders && filtered.length === 0 && <p className="side-empty">{activeFilter ? 'Keine Notizen in diesem Tag.' : 'Noch keine Notizen.'}</p>}
        </nav>
        )}

        <div className="side-foot">
          <InstallButton />
          <VaultSwitcher />
          <ReportButton />
        </div>
        </div>
        <div className="side-panel side-panel-settings" {...inert(!inSettings)}>
          <SettingsSideNav />
        </div>
        </div>
      </aside>
    </>
  );
}

/** Nicht sichtbares Feld der Leiste: weder fokussierbar noch für Screenreader (React 18 kennt `inert` noch nicht als Prop). */
const inert = (on: boolean) => (on ? ({ inert: '' } as object) : {});
