import { useEffect, useMemo, useRef, useState } from 'react';
import { NEW_KINDS, noteSnippet } from './noteKind';
import { useSearch } from '@/search/useSearch';
import { useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Icon, type IconName } from '@/ui/Icon';
import { TagChip } from '@/ui/TagChip';
import { Popover } from '@/blocks/collection/Popover';
import { useNotes } from '@/hooks/useNotes';
import { useFolderDefs, useFolders } from '@/hooks/useFolders';
import { useTags } from '@/hooks/useTags';
import type { Note, Tag } from '@/storage';
import { createNote, seedIfFirstRun, toggleStar } from './actions';
import { FolderIcon } from './FolderIcon';
import { folderLabel, folderOf } from './folders';
import { noteMenu } from './noteMenu';
import { showContextMenu } from '@/ui/contextMenu';
import { noteHref } from './noteLinks';
import { useViewed } from './recentViews';
import { NotePreview } from './NotePreview';
import type { LayoutContext } from './AppLayout';
import { plural } from '@/ui/plural';
import { formatShortcut } from '@/ui/shortcut';
import { FOCUS_SEARCH_EVENT } from './activeNote';
import { addSavedSearch, useSavedSearches } from '@/search/saved';
import { promptDialog } from '@/ui/Dialog';

type Layout = 'grid' | 'mosaic' | 'list';
type Group = 'none' | 'folder' | 'tag' | 'date';
type Sort = 'name' | 'viewed' | 'created' | 'updated';
type Size = 's' | 'm' | 'l';

interface Prefs {
  layout: Layout;
  group: Group;
  sort: Sort;
  asc: boolean;
  size: Size;
  tag: string | null;
  /** Tag-Leiste über den Notizen zeigen. */
  showTags: boolean;
}

const PREFS_KEY = 'mitschrift-home';
const defaults: Prefs = { layout: 'grid', group: 'none', sort: 'updated', asc: false, size: 'm', tag: null, showTags: true };

function loadPrefs(): Prefs {
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return defaults;
  }
}

const layouts: { value: Layout; label: string; icon: IconName }[] = [
  { value: 'grid', label: 'Raster', icon: 'layoutGrid' },
  { value: 'mosaic', label: 'Mosaik', icon: 'layoutMosaic' },
  { value: 'list', label: 'Liste', icon: 'layoutList' },
];
const groups: { value: Group; label: string }[] = [
  { value: 'none', label: 'Keine' },
  { value: 'folder', label: 'Ordnern' },
  { value: 'tag', label: 'Tags' },
  { value: 'date', label: 'Datum' },
];
const sorts: { value: Sort; label: string; asc: [string, string] }[] = [
  { value: 'updated', label: 'Bearbeitet', asc: ['Älteste zuerst', 'Neueste zuerst'] },
  { value: 'viewed', label: 'Zuletzt angesehen', asc: ['Älteste zuerst', 'Neueste zuerst'] },
  { value: 'created', label: 'Erstellt', asc: ['Älteste zuerst', 'Neueste zuerst'] },
  { value: 'name', label: 'Name', asc: ['A → Z', 'Z → A'] },
];
/** Schnellfilter im Menü der Suche (Syntax wie im Suchfeld). */
const QUICK_FILTERS: { label: string; query: string; icon: IconName }[] = [
  { label: 'Favoriten', query: 'ist:favorit', icon: 'star' },
  { label: 'Offene Aufgaben', query: 'hat:offen', icon: 'checkbox' },
  { label: 'Mit Karteikarten', query: 'hat:karteikarten', icon: 'cards' },
  { label: 'Mit Bildern', query: 'hat:bild', icon: 'image' },
  { label: 'Vorlagen', query: 'ist:vorlage', icon: 'copy' },
];

const sizes: { value: Size; label: string }[] = [
  { value: 's', label: 'S' },
  { value: 'm', label: 'M' },
  { value: 'l', label: 'L' },
];

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const title = (n: Note) => n.title.trim() || 'Ohne Titel';

const DAY = 86_400_000;

/** So viele Kacheln werden zunächst gerendert; beim Scrollen kommen weitere dazu (große Vaults mit zehntausenden Notizen). */
const PAGE_SIZE = 60;

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Zeitraum-Gruppe eines Datums: Heute, Gestern, … danach Monate. */
function dateBucket(ts: number | undefined): { key: string; label: string } {
  if (!ts) return { key: 'never', label: 'Nie geöffnet' };
  const today = startOfDay(Date.now());
  const day = startOfDay(ts);
  if (day >= today) return { key: 'd0', label: 'Heute' };
  if (day >= today - DAY) return { key: 'd1', label: 'Gestern' };
  if (day >= today - 6 * DAY) return { key: 'd7', label: 'Letzte 7 Tage' };
  if (day >= today - 29 * DAY) return { key: 'd30', label: 'Letzte 30 Tage' };
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return {
    key: `m${d.getFullYear()}-${d.getMonth()}`,
    label: d.toLocaleDateString('de-DE', sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' }),
  };
}

function formatDate(ts: number | undefined): string {
  if (!ts) return 'nie';
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'gerade eben';
  if (diff < 3_600_000) return `vor ${Math.floor(diff / 60_000)} Min.`;
  const d = new Date(ts);
  if (startOfDay(ts) === startOfDay(Date.now())) return `heute, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
  if (startOfDay(ts) === startOfDay(Date.now()) - DAY) return 'gestern';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('de-DE', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

interface Section {
  key: string;
  label: string;
  tag?: Tag;
  folder?: string;
  notes: Note[];
}

/** Startseite: alle Notizen als Raster, Mosaik oder Liste – mit echter Seitenvorschau. */

/** Pfeiltasten in einer role="radiogroup": wählt den Nachbarn aus und setzt den Fokus (Roving-Tabindex). */
function radioKeys<T>(values: T[], current: T, set: (v: T) => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const i = values.indexOf(current);
    const next = (i + dir + values.length) % values.length;
    set(values[next]);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
}

export function HomePage() {
  const notes = useNotes();
  const tags = useTags();
  const folders = useFolders();
  const folderDefs = useFolderDefs();
  const viewed = useViewed();
  const navigate = useNavigate();
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();
  const [seeded, setSeeded] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [query, setQueryState] = useState(() => params.get('q') ?? '');
  const [searchOpen, setSearchOpen] = useState(() => !!params.get('q') || !!(location.state as { focusSearch?: boolean } | null)?.focusSearch);
  const searchRef = useRef<HTMLInputElement>(null);
  const search = useSearch(query);
  const saved = useSavedSearches();
  const [menu, setMenu] = useState<{ kind: 'sort' | 'more' | 'search'; anchor: HTMLElement } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(PAGE_SIZE);
  const moreRef = useRef<HTMLDivElement>(null);

  /** Suche setzen und in der Adresse merken (gespeicherte Suchen verlinken auf `/?q=…`). */
  function setQuery(q: string) {
    setQueryState(q);
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (q) next.set('q', q);
      else next.delete('q');
      return next;
    }, { replace: true });
  }
  // Gespeicherte Suche aus der Seitenleiste, während die Übersicht schon offen ist.
  const urlQuery = params.get('q');
  useEffect(() => {
    if (urlQuery !== null && urlQuery !== query) {
      setQueryState(urlQuery);
      setSearchOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur auf Änderungen der Adresse reagieren
  }, [urlQuery]);
  // ⌘F: Suche aufklappen und fokussieren (auch direkt nach dem Wechsel hierher).
  useEffect(() => {
    const open = () => {
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchRef.current?.focus();
        searchRef.current?.select();
      });
    };
    if ((location.state as { focusSearch?: boolean } | null)?.focusSearch) open();
    window.addEventListener(FOCUS_SEARCH_EVENT, open);
    return () => window.removeEventListener(FOCUS_SEARCH_EVENT, open);
  }, [location.state]);

  useEffect(() => {
    document.title = 'Mitschrift';
    seedIfFirstRun().finally(() => setSeeded(true));
  }, []);

  function update(patch: Partial<Prefs>) {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* ignorieren */
      }
      return next;
    });
  }

  const tagList = useMemo(() => tags ?? [], [tags]);
  const tagById = useMemo(() => new Map(tagList.map((t) => [t.id, t])), [tagList]);
  const activeTag = prefs.tag && tagById.has(prefs.tag) ? prefs.tag : null;
  const byId = useMemo(() => new Map((notes ?? []).map((n) => [n.id, n])), [notes]);

  /** Das Datum, nach dem sortiert/gruppiert wird (bei Name: Bearbeitet). */
  const dateOf = (n: Note): number | undefined =>
    prefs.sort === 'created' ? n.createdAt : prefs.sort === 'viewed' ? viewed[n.id] : n.updatedAt;

  const sorted = useMemo(() => {
    let list = notes ?? [];
    if (activeTag) list = list.filter((n) => n.tags.includes(activeTag));
    if (!search.empty) list = list.filter(search.test);
    const dir = prefs.asc ? 1 : -1;
    return [...list].sort((a, b) => {
      if (prefs.sort === 'name') return dir * collator.compare(title(a), title(b));
      // Nie geöffnete Notizen immer ans Ende.
      const da = dateOf(a) ?? -Infinity;
      const db = dateOf(b) ?? -Infinity;
      if (da === db) return collator.compare(title(a), title(b));
      if (da === -Infinity) return 1;
      if (db === -Infinity) return -1;
      return dir * (da - db);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dateOf hängt nur an prefs.sort/viewed
  }, [notes, search, activeTag, tagById, prefs.sort, prefs.asc, viewed]);

  const sections = useMemo<Section[]>(() => {
    if (prefs.group === 'none') return [{ key: 'all', label: '', notes: sorted }];
    if (prefs.group === 'folder') {
      const byFolder = new Map<string | null, Note[]>();
      for (const n of sorted) {
        const f = folderOf(n, notes ?? []);
        const list = byFolder.get(f);
        if (list) list.push(n);
        else byFolder.set(f, [n]);
      }
      const groups: Section[] = folders.map((f) => ({ key: `ordner:${f}`, label: folderLabel(f), folder: f, notes: byFolder.get(f) ?? [] }));
      groups.push({ key: 'unsorted', label: 'Unsortiert', notes: byFolder.get(null) ?? [] });
      return groups.filter((s) => s.notes.length > 0);
    }
    if (prefs.group === 'tag') {
      // Eine Notiz mit mehreren Tags erscheint in jedem davon.
      const out: Section[] = tagList
        .filter((t) => !activeTag || t.id === activeTag)
        .map((t) => ({ key: t.id, label: t.name, tag: t, notes: sorted.filter((n) => n.tags.includes(t.id)) }));
      out.push({ key: 'untagged', label: 'Ohne Tags', notes: sorted.filter((n) => !n.tags.some((id) => tagById.has(id))) });
      return out.filter((s) => s.notes.length > 0);
    }
    const map = new Map<string, Section>();
    for (const n of sorted) {
      const b = dateBucket(dateOf(n));
      let s = map.get(b.key);
      if (!s) map.set(b.key, (s = { key: b.key, label: b.label, notes: [] }));
      s.notes.push(n);
    }
    return [...map.values()];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dateOf hängt nur an prefs.sort/viewed
  }, [sorted, prefs.group, folders, notes, tagList, activeTag, tagById, prefs.sort, viewed]);

  // Neue Suche, Sortierung, Gruppierung oder Darstellung: wieder von oben anfangen.
  useEffect(() => setShown(PAGE_SIZE), [query, activeTag, prefs.sort, prefs.asc, prefs.group, prefs.layout]);

  const total = sections.reduce((sum, s) => sum + (collapsed.has(s.key) ? 0 : s.notes.length), 0);
  const hasMore = shown < total;
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setShown((n) => n + PAGE_SIZE), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
    // `shown` neu beobachten: ist der Wächter nach dem Nachladen noch sichtbar, geht es gleich weiter.
  }, [hasMore, shown]);

  if (!notes || !tags || !seeded) return null;

  async function onCreate(content = '') {
    const n = await createNote(activeTag || content ? { ...(activeTag ? { tags: [activeTag] } : {}), ...(content ? { content } : {}) } : undefined);
    navigate(noteHref(n.id));
  }

  const menuButton = sidebarOpen ? null : (
    <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label="Seitenleiste einblenden">
      <Icon name="menu" />
    </button>
  );

  if (notes.length === 0) {
    return (
      <div className="home-empty">
        {menuButton && <div className="home-menu">{menuButton}</div>}
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', bounce: 0.3 }}>
          <span className="home-illu" aria-hidden="true">
            <Icon name="note" />
          </span>
          <h1>Leeres Blatt</h1>
          <p>Leg deine erste Notiz an.</p>
          <div className="home-empty-new">
            {NEW_KINDS.map((k) => (
              <button key={k.kind} type="button" className={`b-btn${k.kind === 'text' ? ' b-btn-primary' : ''}`} onClick={() => void onCreate(k.content())}>
                <Icon name={k.icon} /> {k.label}
              </button>
            ))}
          </div>
        </motion.div>
      </div>
    );
  }

  const sortMeta = sorts.find((s) => s.value === prefs.sort)!;
  const dateLabel = prefs.sort === 'created' ? 'Erstellt' : prefs.sort === 'viewed' ? 'Angesehen' : 'Bearbeitet';
  const count = sorted.length;

  const card = (n: Note, sectionKey: string) => {
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    const inFolder = !parent && n.folder && <span className="lib-parent">in {folderLabel(n.folder)}</span>;
    const noteTags = n.tags.map((id) => tagById.get(id)).filter((t): t is Tag => !!t);
    const open = () => navigate(noteHref(n.id));
    const menu = (e: React.MouseEvent) => showContextMenu(e, noteMenu(n, { navigate, notes, folders }));
    const star = (
      <button
        type="button"
        className={`lib-star${n.starred ? ' is-on' : ''}`}
        aria-label={n.starred ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
        title={n.starred ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
        onClick={(e) => {
          e.stopPropagation();
          void toggleStar(n.id, !n.starred);
        }}
      >
        <Icon name="star" />
      </button>
    );
    const date = (
      <span className="lib-date" title={`Bearbeitet ${formatDate(n.updatedAt)} · Erstellt ${formatDate(n.createdAt)}`}>
        {dateLabel} {formatDate(dateOf(n))}
      </span>
    );

    if (prefs.layout === 'list') {
      return (
        <motion.li
          key={`${sectionKey}:${n.id}`}
          layout="position"
          className="lib-row"
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          onContextMenu={menu}
        >
          <a
            href={noteHref(n.id)}
            className="lib-row-link"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              open();
            }}
          >
            <div className="lib-row-thumb">
              <NotePreview note={n} tags={tagList} fit="fixed" />
            </div>
            <div className="lib-row-main">
              <span className="lib-title">
                {title(n)}
                {parent && <span className="lib-parent">in {title(parent)}</span>}
                {inFolder}
              </span>
              <span className="lib-snippet">{noteSnippet(n, 220) || 'Noch kein Inhalt'}</span>
              {noteTags.length > 0 && (
                <span className="lib-row-tags">
                  {noteTags.map((t) => (
                    <TagChip key={t.id} tag={t} />
                  ))}
                </span>
              )}
            </div>
            <div className="lib-row-dates">
              <span>
                <em>Bearbeitet</em> {formatDate(n.updatedAt)}
              </span>
              <span>
                <em>Erstellt</em> {formatDate(n.createdAt)}
              </span>
              <span>
                <em>Angesehen</em> {formatDate(viewed[n.id])}
              </span>
            </div>
          </a>
          {star}
        </motion.li>
      );
    }

    return (
      <motion.li
        key={`${sectionKey}:${n.id}`}
        layout="position"
        className="lib-card"
        transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        onContextMenu={menu}
      >
        <a
          href={noteHref(n.id)}
          className="lib-card-link"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            open();
          }}
        >
          <div className="lib-card-preview">
            <NotePreview note={n} tags={tagList} fit={prefs.layout === 'mosaic' ? 'natural' : 'fixed'} />
          </div>
          <div className="lib-card-info">
            <span className="lib-title">{title(n)}</span>
            <span className="lib-meta">
              {noteTags.length > 0 && (
                <span className="lib-dots">
                  {noteTags.map((t) => (
                    <span key={t.id} className="tag-dot" data-color={t.color} title={t.name} />
                  ))}
                </span>
              )}
              {date}
              {parent && <span className="lib-parent">in {title(parent)}</span>}
              {inFolder}
            </span>
          </div>
        </a>
        {star}
      </motion.li>
    );
  };

  function toggleSection(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="lib-screen">
      <main className="lib">
        <div className="lib-bar2">
          {/* Breit sitzt der Umschalter in der Tab-Leiste; schmal fehlt die, dann hier. */}
          {menuButton && <span className="lib-menu">{menuButton}</span>}
          <button type="button" className="lib-new" onClick={() => void onCreate()} onContextMenu={(e) => showContextMenu(e, NEW_KINDS.map((k) => ({ label: k.label, action: () => void onCreate(k.content()) })))} aria-label="Neue Notiz" title={`Neue Notiz (${formatShortcut('⌥⌘N')})`}>
            <Icon name="plus" />
          </button>
          <h1 className="lib-title">
            Alle Dokumente
            <span className="lib-title-count">{count === notes.length ? notes.length : `${count} / ${notes.length}`}</span>
          </h1>

          <div className="lib-tools">
            <div className="lib-seg" role="radiogroup" aria-label="Darstellung" onKeyDown={radioKeys(layouts.map((l) => l.value), prefs.layout, (layout) => update({ layout }))}>
              {layouts.map((l) => (
                <button
                  key={l.value}
                  type="button"
                  role="radio"
                  aria-checked={prefs.layout === l.value}
                  tabIndex={prefs.layout === l.value ? 0 : -1}
                  aria-label={l.label}
                  title={l.label}
                  className={prefs.layout === l.value ? 'is-on' : ''}
                  onClick={() => update({ layout: l.value })}
                >
                  {prefs.layout === l.value && <motion.span layoutId="lib-seg-pill" className="lib-seg-pill" transition={{ type: 'spring', bounce: 0.2, duration: 0.4 }} />}
                  <Icon name={l.icon} />
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`lib-tool${menu?.kind === 'sort' ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === 'sort'}
              aria-label={`Sortieren: ${sortMeta.label}`}
              title={`Sortieren: ${sortMeta.label}`}
              onClick={(e) => setMenu(menu?.kind === 'sort' ? null : { kind: 'sort', anchor: e.currentTarget })}
            >
              <Icon name={prefs.asc ? 'sortAsc' : 'sortDesc'} />
            </button>

            <button
              type="button"
              className={`lib-tool${menu?.kind === 'more' ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={menu?.kind === 'more'}
              aria-label="Weitere Optionen"
              title="Weitere Optionen"
              onClick={(e) => setMenu(menu?.kind === 'more' ? null : { kind: 'more', anchor: e.currentTarget })}
            >
              <Icon name="more" />
            </button>

            <div className={`lib-find${searchOpen || query ? ' is-open' : ''}${menu?.kind === 'search' ? ' is-menu' : ''}`}>
              <button
                type="button"
                className="lib-find-btn"
                aria-label="Suchen"
                title={`Suchen (${formatShortcut('⌘F')})`}
                onClick={() => {
                  setSearchOpen(true);
                  requestAnimationFrame(() => searchRef.current?.focus());
                }}
              >
                <Icon name="search" />
              </button>
              {(searchOpen || query) && (
                <input
                  ref={searchRef}
                  value={query}
                  aria-label="Notizen durchsuchen"
                  placeholder="Suchen"
                  onChange={(e) => setQuery(e.target.value)}
                  onBlur={() => !query && setSearchOpen(false)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Escape') return;
                    e.preventDefault();
                    setQuery('');
                    setSearchOpen(false);
                    e.currentTarget.blur();
                  }}
                />
              )}
              {query && (
                <button type="button" className="lib-find-x" aria-label="Suche leeren" onClick={() => (setQuery(''), searchRef.current?.focus())}>
                  <Icon name="x" />
                </button>
              )}
              <button
                type="button"
                className="lib-find-caret"
                aria-haspopup="menu"
                aria-expanded={menu?.kind === 'search'}
                aria-label="Filter"
                title="Filter und gespeicherte Suchen"
                onClick={(e) => setMenu(menu?.kind === 'search' ? null : { kind: 'search', anchor: e.currentTarget.parentElement! })}
              >
                <Icon name="chevron" />
              </button>
            </div>
          </div>
        </div>

        {prefs.showTags && tagList.length > 0 && (
          <div className="lib-tags" role="group" aria-label="Nach Tag filtern">
            {tagList.map((t) => (
              <TagChip key={t.id} tag={t} active={activeTag === t.id} onClick={() => update({ tag: activeTag === t.id ? null : t.id })} />
            ))}
          </div>
        )}

        {count === 0 ? (
          <p className="lib-empty">{query ? `Nichts gefunden für „${query}“.` : 'Keine Notizen in diesem Tag.'}</p>
        ) : (
          (() => {
            let budget = shown;
            return sections.map((s) => {
            const isCollapsed = collapsed.has(s.key);
            const visible = isCollapsed ? [] : s.notes.slice(0, Math.max(budget, 0));
            budget -= visible.length;
            return (
              <section key={`${prefs.group}:${s.key}`} className="lib-section">
                {s.label && (
                  <button type="button" className="lib-section-head" aria-expanded={!isCollapsed} onClick={() => toggleSection(s.key)}>
                    <Icon name="chevron" className={`lib-twisty${isCollapsed ? ' is-closed' : ''}`} />
                    {s.folder && <FolderIcon def={folderDefs.get(s.folder)} />}
                    {s.tag && <span className="tag-dot" data-color={s.tag.color} />}
                    <span>{s.label}</span>
                    <span className="lib-count">{s.notes.length}</span>
                  </button>
                )}
                <AnimatePresence initial={false}>
                  {!isCollapsed && (
                    <motion.ul
                      className={`lib-${prefs.layout} lib-size-${prefs.size}`}
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                    >
                      {visible.map((n) => card(n, s.key))}
                    </motion.ul>
                  )}
                </AnimatePresence>
              </section>
            );
            });
          })()
        )}
        {hasMore && (
          <div ref={moreRef} className="lib-more">
            <button type="button" className="b-btn" onClick={() => setShown((n) => n + PAGE_SIZE)}>
              Mehr anzeigen ({plural(total - shown, 'weitere Notiz', 'weitere Notizen')})
            </button>
          </div>
        )}
      </main>

      {menu && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(null)} align="end">
          <div className="b-pop-list lib-menu">
            {menu.kind === 'sort' && (
              <>
                <p className="b-pop-label">Sortieren nach</p>
                {sorts.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    className={`b-pop-item${prefs.sort === s.value ? ' is-active' : ''}`}
                    // Name standardmäßig A → Z, Daten neueste zuerst.
                    onClick={() => update({ sort: s.value, asc: s.value === prefs.sort ? prefs.asc : s.value === 'name' })}
                  >
                    {s.label}
                    {prefs.sort === s.value && <Icon name="check" className="b-pop-check" />}
                  </button>
                ))}
                <hr className="b-pop-sep" />
                {[true, false].map((asc) => (
                  <button key={String(asc)} type="button" className={`b-pop-item${prefs.asc === asc ? ' is-active' : ''}`} onClick={() => update({ asc })}>
                    <Icon name={asc ? 'sortAsc' : 'sortDesc'} className="b-pop-icon" />
                    {sortMeta.asc[asc ? 0 : 1]}
                    {prefs.asc === asc && <Icon name="check" className="b-pop-check" />}
                  </button>
                ))}
              </>
            )}
            {menu.kind === 'more' && (
              <>
                <p className="b-pop-label">Gruppieren</p>
                {groups.map((g) => (
                  <button key={g.value} type="button" className={`b-pop-item${prefs.group === g.value ? ' is-active' : ''}`} onClick={() => update({ group: g.value })}>
                    {g.value === 'none' ? 'Nicht gruppieren' : `Nach ${g.label}`}
                    {prefs.group === g.value && <Icon name="check" className="b-pop-check" />}
                  </button>
                ))}
                {prefs.layout !== 'list' && (
                  <>
                    <hr className="b-pop-sep" />
                    <div className="lib-menu-row">
                      <span>Kachelgröße</span>
                      <div className="lib-seg lib-size" role="radiogroup" aria-label="Kachelgröße" onKeyDown={radioKeys(sizes.map((s) => s.value), prefs.size, (size) => update({ size }))}>
                        {sizes.map((s) => (
                          <button key={s.value} type="button" role="radio" aria-checked={prefs.size === s.value} tabIndex={prefs.size === s.value ? 0 : -1} className={prefs.size === s.value ? 'is-on' : ''} onClick={() => update({ size: s.value })}>
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                <hr className="b-pop-sep" />
                <button type="button" className="b-pop-item" onClick={() => update({ showTags: !prefs.showTags })}>
                  Tags anzeigen
                  {prefs.showTags && <Icon name="check" className="b-pop-check" />}
                </button>
              </>
            )}
            {menu.kind === 'search' && (
              <>
                <p className="b-pop-label">Filter</p>
                {QUICK_FILTERS.map((f) => (
                  <button
                    key={f.query}
                    type="button"
                    className={`b-pop-item${query.trim() === f.query ? ' is-active' : ''}`}
                    onClick={() => {
                      setQuery(query.trim() === f.query ? '' : f.query);
                      setSearchOpen(true);
                      setMenu(null);
                    }}
                  >
                    <Icon name={f.icon} className="b-pop-icon" />
                    {f.label}
                    {query.trim() === f.query && <Icon name="check" className="b-pop-check" />}
                  </button>
                ))}
                {saved.length > 0 && (
                  <>
                    <hr className="b-pop-sep" />
                    <p className="b-pop-label">Gespeichert</p>
                    {saved.map((x) => (
                      <button key={x.id} type="button" className={`b-pop-item${query.trim() === x.query ? ' is-active' : ''}`} onClick={() => (setQuery(x.query), setSearchOpen(true), setMenu(null))}>
                        <Icon name="search" className="b-pop-icon" />
                        {x.name}
                      </button>
                    ))}
                  </>
                )}
                {query.trim() && !saved.some((x) => x.query === query.trim()) && (
                  <>
                    <hr className="b-pop-sep" />
                    <button
                      type="button"
                      className="b-pop-item"
                      onClick={() => {
                        setMenu(null);
                        void promptDialog('Name der gespeicherten Suche', query.trim(), { confirmLabel: 'Speichern' }).then((name) => {
                          if (name !== null) addSavedSearch(name, query);
                        });
                      }}
                    >
                      <Icon name="star" className="b-pop-icon" />
                      Suche speichern …
                    </button>
                  </>
                )}
                <p className="lib-menu-tip">Im Suchfeld geht auch tag:mathe, ordner:schule, hat:quiz, ist:vorlage oder titel:…</p>
              </>
            )}
          </div>
        </Popover>
      )}
    </div>
  );
}
