import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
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
import { themeMeta, useTheme } from './theme';
import { FOCUS_SEARCH_EVENT } from './activeNote';
import { confirmDialog } from '@/ui/Dialog';
import { formatShortcut } from '@/ui/shortcut';
import { cleanupDrafts } from './draftNotes';
import { noteText } from './noteText';
import { ensureDailyNote } from './dailyNote';
import { planFor } from '@/learn/plan';
import { useEvents } from './eventStore';
import { openInNewTab, setSplit } from './tabs';
import { SidebarMenu } from './ShellMenus';
import { useShellView } from './shellView';
import { useActiveNote } from './activeNote';
import { OutlineTab } from '@/editor/OutlineTab';
import { loadLearnPrefs, studyStats, useReviews } from '@/learn/store';
import { useSearch } from '@/search/useSearch';
import { addSavedSearch, removeSavedSearch, useSavedSearches } from '@/search/saved';
import { TagManager } from './TagManager';
import { InstallButton } from './InstallButton';
import { VaultSwitcher } from './VaultSwitcher';
import { noteMenu } from './noteMenu';
import { ReportButton } from './ReportDialog';
import { SidebarLegal } from '@/legal/LegalLinks';
import { showContextMenu } from '@/ui/contextMenu';
import { useKeyState, useSession } from '@/account';
import { betaEnabled } from '@/sync/beta';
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

/** Linke Leiste: Suche (⌘F), neue Notiz, Favoriten und alle Notizen. */
export function Sidebar({ open, onClose, onToggle }: SidebarProps) {
  const notes = useNotes();
  const tags = useTags();
  const [query, setQuery] = useState('');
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
  const [searchOpen, setSearchOpen] = useState(false);
  const { left, hidden: hiddenItems } = useShellView();
  const openEditor = useActiveNote()?.editor;
  const [scrolled, setScrolled] = useState(false);

  function setFilter(next: string | null) {
    setTagFilter(next);
    try {
      if (next) localStorage.setItem(TAG_FILTER_KEY, next);
      else localStorage.removeItem(TAG_FILTER_KEY);
    } catch {
      /* ignorieren */
    }
  }
  const searchRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const [openIds, setOpenIds] = useState(loadOpen);
  const [dragId, setDragId] = useState<string | null>(null);
  /** Ablageziel beim Ziehen: Notiz-ID oder `root` für die oberste Ebene. */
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

  const children = useMemo(() => childrenMap(notes ?? []), [notes]);

  // Unberührte „Neue Notiz“-Entwürfe der letzten Sitzung wegräumen.
  useEffect(cleanupDrafts, []);
  const { theme, next } = useTheme();
  const themeLabel = themeMeta.find((m) => m.value === theme)?.label ?? theme;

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
  const sharedOn = betaEnabled() && !!me && keyState === 'ready';
  const shared = useSharedWithMe(sharedOn);

  const links = [
    { path: '/dateien', label: 'Dateien', icon: 'folder' },
    { path: '/papierkorb', label: 'Papierkorb', icon: 'trash' },
    { path: '/einstellungen', label: `Einstellungen (${formatShortcut('⌘,')})`, icon: 'gear' },
  ] as const;

  useEffect(() => {
    // ⌘F bzw. Menü „Seitenleiste durchsuchen“: Leiste ist dann schon offen, nach dem Einblenden fokussieren.
    function onFocusSearch() {
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      });
    }
    window.addEventListener(FOCUS_SEARCH_EVENT, onFocusSearch);
    return () => {
      window.removeEventListener(FOCUS_SEARCH_EVENT, onFocusSearch);
    };
  }, []);

  const search = useSearch(query);
  const saved = useSavedSearches();
  const filtered = useMemo(() => {
    if (!notes) return [];
    const byTag = activeFilter ? notes.filter((n) => n.tags.includes(activeFilter)) : notes;
    if (search.empty) return byTag;
    return byTag.filter(search.test);
  }, [notes, search, activeFilter]);

  const starred = filtered.filter((n) => n.starred);
  const rest = filtered.filter((n) => !n.starred);
  // Ohne Suche/Filter als Baum (Unterseiten eingerückt), sonst als flache Trefferliste.
  const asTree = !query.trim() && !activeFilter;
  const roots = children.get(null) ?? [];
  // Bei Zehntausenden Notizen (großer Vault) nur einen Ausschnitt zeichnen – sonst friert die Leiste ein. Suche und Filter sehen weiter alle.
  const [shown, setShown] = useState(SHOWN_STEP);
  useEffect(() => setShown(SHOWN_STEP), [query, activeFilter]);
  const list = asTree ? roots : rest;
  const hidden = Math.max(0, list.length - shown);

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

  const canDrop = (target: string | null) => !!dragId && !!notes && dragId !== target && canMoveUnder(dragId, target, notes);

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
    const id = dragId;
    setDragId(null);
    setDropTarget(null);
    if (!id || !notes || !canDrop(target)) return;
    if (await moveNote(id, target, notes)) {
      if (target) setOpen(target, true);
    }
  }

  const renderItem = (n: Note, depth: number | null = null) => {
    const kids = depth === null ? [] : children.get(n.id) ?? [];
    const isOpen = kids.length > 0 && openIds.has(n.id);
    return (
      <motion.li
        key={n.id}
        layout="position"
        initial={{ opacity: 0, x: -8 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -8 }}
        transition={{ duration: 0.18 }}
        className={depth === null ? undefined : 'side-tree-item'}
        style={depth === null ? undefined : ({ '--depth': depth } as React.CSSProperties)}
      >
        <div
          className={`side-row${dropTarget === n.id ? ' is-drop' : ''}${dragId === n.id ? ' is-dragging' : ''}`}
          onContextMenu={(e) => showContextMenu(e, noteMenu(n, { navigate, notes, addChild: () => void onCreateChild(n), remove: () => void onDelete(n) }))}
          onDragOver={(e) => dragOver(e, n.id)}
          onDragLeave={() => setDropTarget((t) => (t === n.id ? null : t))}
          onDrop={(e) => drop(e, n.id)}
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
              setDragId(n.id);
            }}
            onDragEnd={() => {
              setDragId(null);
              setDropTarget(null);
            }}
            onClick={(e) => {
              // ⌘/Strg-Klick: neuer Tab; ⌥-Klick: rechts daneben (geteilte Ansicht).
              if (e.metaKey || e.ctrlKey) {
                e.preventDefault();
                navigate(openInNewTab(noteHref(n.id), location.pathname));
              } else if (e.altKey) {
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
            title="⌘-Klick: neuer Tab · ⌥-Klick: rechts daneben"
          >
            <span className="side-note-title">
              {n.starred && <Icon name="star" className="side-star" />}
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
              <span className="side-note-preview">{noteText(n).slice(0, 160)}</span>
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
        className={`side${open ? ' is-open' : ''}${scrolled ? ' is-scrolled' : ''}`}
        aria-label="Notizen"
        aria-hidden={!open}
        onScroll={(e) => {
          const y = e.currentTarget.scrollTop;
          setScrolled(y > 4);
        }}
      >
        <div className="side-top">
          <div className="side-head" data-tauri-drag-region>
            <button type="button" className="side-brand" onClick={() => go('/')} title="Alle Dokumente">
              <span className="side-logo" aria-hidden="true" />
              Mitschrift
            </button>
            <span className="side-head-actions">
              <button
                type="button"
                className={`icon-btn${searchOpen ? ' active' : ''}`}
                aria-label="Suchen"
                title={`Suchen (${formatShortcut('⌘F')})`}
                onClick={() => {
                  if (searchOpen) setQuery('');
                  else requestAnimationFrame(() => searchRef.current?.focus());
                  setSearchOpen(!searchOpen);
                }}
              >
                <Icon name="search" />
              </button>
              <button type="button" className="icon-btn" onClick={next} aria-label={`Farbschema: ${themeLabel}`} title={`Farbschema: ${themeLabel}`}>
                <span className={`theme-dot theme-${theme}`} />
              </button>
              <span className="split-btn">
                <button type="button" className="icon-btn" onClick={onToggle} aria-label="Seitenleiste ausblenden" title="Seitenleiste ausblenden">
                  <Icon name="sidebar" />
                </button>
                <SidebarMenu />
              </span>
            </span>
          </div>

          {(searchOpen || query) && (
            <label className="side-search">
              <Icon name="search" />
              <input
                ref={searchRef}
                value={query}
                placeholder="Suchen, z. B. tag:mathe hat:aufgabe"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  setQuery('');
                  setSearchOpen(false);
                }}
              />
              {query.trim() && !saved.some((x) => x.query === query.trim()) && (
                <button
                  type="button"
                  className="side-search-save"
                  title="Suche speichern"
                  aria-label="Suche speichern"
                  onClick={(e) => {
                    e.preventDefault();
                    const name = window.prompt('Name der gespeicherten Suche', query.trim());
                    if (name !== null) addSavedSearch(name, query);
                  }}
                >
                  <Icon name="star" />
                </button>
              )}
            </label>
          )}
        </div>

        <div className="side-menu" role="navigation" aria-label="Bereiche">
          {item('Neues Dokument', 'plus', false, () => void onCreate(), {
            label: 'Neues Dokument aus Vorlage',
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
          {sharedOn && shared.items.length > 0 && item(shared.unseen ? `Mit mir geteilt · ${shared.unseen} neu` : 'Mit mir geteilt', 'group', location.pathname.startsWith('/geteilt'), () => go('/geteilt'))}
          {!hiddenItems.includes('/handbuch') && item('Handbuch', 'sparkle', location.pathname.startsWith('/handbuch'), () => go('/handbuch'))}
        </div>
        <div className="side-sep" />

        {templateMenu && (
          <Popover anchor={templateMenu} onClose={() => setTemplateMenu(null)} className="side-tpl-pop">
            <div className="b-pop-list">
              <p className="b-pop-label">Neue Notiz aus Vorlage</p>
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

        {left === 'outline' && openEditor && location.pathname.startsWith('/n/') && !query ? (
          <div className="side-outline">
            <OutlineTab editor={openEditor} />
          </div>
        ) : (
        <nav
          className={`side-list${dropTarget === 'root' ? ' is-drop-root' : ''}`}
          onDragOver={(e) => asTree && dragOver(e, null)}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null);
          }}
          onDrop={(e) => drop(e, null)}
        >
          {saved.length > 0 && (
            <>
              <h3>Gespeicherte Suchen</h3>
              <ul className="side-saved">
                {saved.map((x) => (
                  <li key={x.id} className={x.query === query.trim() ? 'is-active' : undefined}>
                    <button type="button" className="side-saved-btn" title={x.query} onClick={() => setQuery(x.query)}>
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
            <h3>{query ? 'Treffer' : 'Dokumente'}</h3>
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
            <AnimatePresence initial={false}>{list.slice(0, shown).map((n) => (asTree ? renderItem(n, 0) : renderItem(n)))}</AnimatePresence>
          </ul>
          {hidden > 0 && (
            <button type="button" className="side-more" onClick={() => setShown((n) => n + SHOWN_STEP)}>
              {Math.min(hidden, SHOWN_STEP).toLocaleString('de-DE')} weitere anzeigen ({hidden.toLocaleString('de-DE')} ausgeblendet – oder oben suchen)
            </button>
          )}
          {notes && filtered.length === 0 && <p className="side-empty">{query ? 'Nichts gefunden.' : activeFilter ? 'Keine Notizen in diesem Tag.' : 'Noch keine Notizen.'}</p>}
        </nav>
        )}

        <div className="side-foot">
          <div className="side-links">
            {links.map((l) => (
              <button key={l.path} type="button" className={location.pathname.startsWith(l.path) ? 'active' : ''} aria-label={l.label} title={l.label} onClick={() => go(l.path)}>
                <Icon name={l.icon} />
              </button>
            ))}
          </div>
          <InstallButton />
          <VaultSwitcher />
          <ReportButton />
          <SidebarLegal />
        </div>
      </aside>
    </>
  );
}
