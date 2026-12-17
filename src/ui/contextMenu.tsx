import type { Editor } from '@tiptap/react';
import { openExternal } from '@/platform/openExternal';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { isTauri } from '@/platform';
import { toAccelerator } from '@/platform/nativeMenu';
import { formatShortcut } from './shortcut';
import { pasteInto } from './clipboard';
import { Icon, type IconName } from './Icon';

/**
 * Kontextmenüs (Rechtsklick) für die ganze App.
 *
 * - In der App (Tauri) ein natives macOS-Menü; Ausschneiden/Kopieren/Einsetzen sind dort Systemeinträge.
 * - Im Web ein eigenes Menü im Stil der Menüleiste.
 *
 * Bereiche mit eigenem Menü (Editor, Notizen …) rufen {@link showContextMenu} aus ihrem `contextmenu`-Handler.
 * Was keiner behandelt, landet im Rückfall von {@link ContextMenuHost}: Links bekommen ein eigenes Menü, sonst
 * bleibt in der App alles still (kein „Neu laden“ der WebView), im Web gilt das des Browsers.
 *
 * Bewusst **nicht** ersetzt: Rechtsklick in markierten Text und in Eingabefelder. Dort bringt das System
 * Nachschlagen, Übersetzen, Schreibtools, Rechtschreibung, Sprachausgabe, Dienste – das lässt sich nicht nachbauen.
 */

export type CtxItem = {
  type?: undefined;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
  action?: () => void;
  submenu?: CtxEntry[];
  /** Kleines Symbol hinter dem Text (z. B. Cloud bei synchronisierten Vaults). Im nativen Menü der App wird `label` angehängt. */
  badge?: { icon: IconName; label: string };
  /** Systemeintrag: in der App vom Betriebssystem ausgeführt (wirkt auf das fokussierte Feld). Im Web gilt `action`, falls gesetzt. */
  system?: 'Cut' | 'Copy' | 'Paste' | 'SelectAll';
};
export type CtxEntry = CtxItem | { type: 'separator' };

export const CTX_SEP: CtxEntry = { type: 'separator' };
const isItem = (e: CtxEntry): e is CtxItem => e.type !== 'separator';

/** Ausschneiden / Kopieren / Einsetzen – mit `canCopy=false` nur Einsetzen aktiv. Mit `editor` setzt das Web-Menü dort ein. */
export function clipboardEntries(canCopy: boolean, editor?: Editor | null): CtxEntry[] {
  return [
    { label: 'Ausschneiden', shortcut: '⌘X', system: 'Cut', disabled: !canCopy },
    { label: 'Kopieren', shortcut: '⌘C', system: 'Copy', disabled: !canCopy },
    { label: 'Einsetzen', shortcut: '⌘V', system: 'Paste', ...(editor ? { action: () => void pasteInto(editor) } : {}) },
  ];
}

/** Doppelte und Randtrenner entfernen, damit bedingte Abschnitte keine Löcher lassen. */
function tidy(entries: CtxEntry[]): CtxEntry[] {
  const out: CtxEntry[] = [];
  for (const e of entries) {
    if (!isItem(e) && (out.length === 0 || !isItem(out[out.length - 1]))) continue;
    out.push(isItem(e) && e.submenu ? { ...e, submenu: tidy(e.submenu) } : e);
  }
  while (out.length && !isItem(out[out.length - 1])) out.pop();
  return out;
}

/** Web: Systemeinträge selbst ausführen. */
function runSystem(kind: NonNullable<CtxItem['system']>) {
  if (kind === 'Paste') return void pasteInto(null);
  document.execCommand(kind === 'Cut' ? 'cut' : kind === 'Copy' ? 'copy' : 'selectAll');
}

// ---------- Öffnen ----------

/** Zeigt ein Kontextmenü an der Mausposition und verhindert das des Browsers/der WebView. */
export function showContextMenu(e: MouseEvent | React.MouseEvent, entries: CtxEntry[]) {
  e.preventDefault();
  e.stopPropagation();
  const list = tidy(entries);
  if (!list.length) return;
  if (isTauri) void showNative(e.clientX, e.clientY, list);
  else openWeb({ x: e.clientX, y: e.clientY, entries: list });
}

async function showNative(x: number, y: number, entries: CtxEntry[]) {
  const { Menu } = await import('@tauri-apps/api/menu');
  const { LogicalPosition } = await import('@tauri-apps/api/dpi');
  type Opt = Parameters<typeof Menu.new>[0] extends { items?: (infer I)[] } | undefined ? I : never;
  const build = (list: CtxEntry[]): Opt[] =>
    list.map((e): Opt => {
      if (!isItem(e)) return { item: 'Separator' } as Opt;
      if (e.system) return { item: e.system, text: e.label } as Opt;
      if (e.submenu) return { text: e.label, enabled: !e.disabled, items: build(e.submenu) } as Opt;
      const base = { text: e.badge ? `${e.label} (${e.badge.label})` : e.label, enabled: !e.disabled, accelerator: toAccelerator(e.shortcut), action: () => e.action?.() };
      return (e.checked !== undefined ? { ...base, checked: e.checked } : base) as Opt;
    });
  try {
    const menu = await Menu.new({ items: build(entries) });
    await menu.popup(new LogicalPosition(x, y));
  } catch (err) {
    console.warn('Mitschrift: Kontextmenü fehlgeschlagen', err);
  }
}

// ---------- Web-Menü ----------

interface WebMenu {
  x: number;
  y: number;
  entries: CtxEntry[];
}
let webMenu: WebMenu | null = null;
const listeners = new Set<() => void>();
function openWeb(m: WebMenu | null) {
  webMenu = m;
  listeners.forEach((l) => l());
}

// ---------- Rechtsklick in eine Markierung? ----------

/**
 * Lag der Rechtsklick in einer schon bestehenden Textmarkierung? Gemessen beim Drücken der Maustaste –
 * danach markiert macOS von sich aus das Wort unter dem Zeiger, dann wäre es nicht mehr zu unterscheiden.
 */
let downInSelection = false;

function trackRightDown(e: MouseEvent) {
  if (e.button !== 2 && !(e.button === 0 && e.ctrlKey)) return;
  downInSelection = false;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return;
  for (let i = 0; i < sel.rangeCount; i++) {
    for (const r of sel.getRangeAt(i).getClientRects()) {
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        downInSelection = true;
        return;
      }
    }
  }
}

/** Für `contextmenu`-Handler: Rechtsklick in markierten Text → System-Menü durchlassen. */
export const rightClickInSelection = () => downInSelection;

// ---------- Rückfall ----------

function fallback(e: MouseEvent) {
  if (e.defaultPrevented) return;
  const target = e.target instanceof Element ? e.target : null;
  const link = target?.closest<HTMLAnchorElement>('a[href]');
  if (link && !link.href.startsWith('javascript:')) {
    showContextMenu(e, linkEntries(link.href));
    return;
  }
  // Markierter Text und Eingabefelder: Menü des Systems (Schreibtools, Nachschlagen, Rechtschreibung …).
  if (downInSelection || target?.closest('input, textarea, [contenteditable="true"]')) return;
  // App: sonst kein Menü der WebView („Neu laden“, „Element untersuchen“).
  if (isTauri) e.preventDefault();
}

/** Einträge für einen Link: öffnen und Adresse kopieren. */
export function linkEntries(href: string): CtxEntry[] {
  const external = !href.startsWith(window.location.origin);
  return [
    { label: external ? 'Link im Browser öffnen' : 'Link öffnen', action: () => openLink(href, external) },
    { label: 'Link-Adresse kopieren', action: () => void navigator.clipboard.writeText(href) },
  ];
}

function openLink(href: string, external: boolean) {
  if (!external) {
    // Interner Link: über den Router (Klick auf einen unsichtbaren Link), damit die App nicht neu lädt.
    const a = document.createElement('a');
    a.href = href;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return;
  }
  void openExternal(href);
}

/**
 * Einmal in der App einbinden: zeichnet das Web-Menü und behandelt Rechtsklicks, die kein Bereich selbst
 * übernommen hat.
 */
export function ContextMenuHost() {
  const menu = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => webMenu,
  );

  useEffect(() => {
    document.addEventListener('mousedown', trackRightDown, true);
    document.addEventListener('contextmenu', fallback);
    return () => {
      document.removeEventListener('mousedown', trackRightDown, true);
      document.removeEventListener('contextmenu', fallback);
    };
  }, []);

  if (!menu || isTauri) return null;
  return createPortal(<WebContextMenu key={`${menu.x},${menu.y}`} menu={menu} />, document.body);
}

function WebContextMenu({ menu }: { menu: WebMenu }) {
  const ref = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const [path, setPath] = useState<number[]>([]);

  // Im Fenster halten: notfalls nach links/oben aufklappen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    setPos({
      left: menu.x + w > window.innerWidth - 4 ? Math.max(4, menu.x - w) : menu.x,
      top: menu.y + h > window.innerHeight - 4 ? Math.max(4, window.innerHeight - h - 4) : menu.y,
    });
  }, [menu]);

  useEffect(() => {
    const close = () => openWeb(null);
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      const levels: CtxEntry[][] = [menu.entries];
      for (const i of path.slice(0, -1)) {
        const sub = levels[levels.length - 1][i];
        if (sub && isItem(sub) && sub.submenu) levels.push(sub.submenu);
      }
      const depth = Math.max(0, path.length - 1);
      const list = levels[depth] ?? menu.entries;
      const current = path.length ? list[path[depth]] : undefined;
      const usable = (x: CtxEntry | undefined) => !!x && isItem(x) && !x.disabled;
      const step = (dir: 1 | -1) => {
        let i = path.length ? path[depth] : dir === 1 ? -1 : list.length;
        for (let k = 0; k < list.length; k++) {
          i = (i + dir + list.length) % list.length;
          if (usable(list[i])) break;
        }
        setPath([...path.slice(0, depth), i]);
      };
      if (e.key === 'Escape') {
        if (path.length > 1) setPath(path.slice(0, -1));
        else close();
      } else if (e.key === 'ArrowDown') step(1);
      else if (e.key === 'ArrowUp') step(-1);
      else if (e.key === 'ArrowRight' && current && isItem(current) && current.submenu) setPath([...path, current.submenu.findIndex(usable)]);
      else if (e.key === 'ArrowLeft' && path.length > 1) setPath(path.slice(0, -1));
      else if (e.key === 'Enter' && current && usable(current)) run(current as CtxItem);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      document.removeEventListener('scroll', close, true);
    };
  }, [menu, path]);

  return (
    <ul
      ref={ref}
      role="menu"
      aria-label="Kontextmenü"
      className="mb-menu ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      // Fokus und Auswahl im Editor behalten, damit Kopieren & Co. auf sie wirken.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <CtxList entries={menu.entries} depth={0} path={path} setPath={setPath} />
    </ul>
  );
}

function run(item: CtxItem) {
  if (item.disabled || item.submenu) return;
  openWeb(null);
  if (item.system && !item.action) runSystem(item.system);
  else item.action?.();
}

function CtxList({ entries, depth, path, setPath }: { entries: CtxEntry[]; depth: number; path: number[]; setPath: (p: number[]) => void }) {
  const items = entries.map((item, i) => {
    if (!isItem(item)) return <li key={`sep-${i}`} role="separator" className="mb-sep" />;
    const isOn = path[depth] === i && !item.disabled;
    return (
      <li
        key={`${item.label}-${i}`}
        role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
        aria-checked={item.checked}
        aria-disabled={item.disabled || undefined}
        aria-haspopup={item.submenu ? 'menu' : undefined}
        className={`mb-item${isOn ? ' is-on' : ''}${item.disabled ? ' is-disabled' : ''}${item.danger ? ' is-danger' : ''}`}
        onMouseEnter={() => setPath([...path.slice(0, depth), i])}
        onClick={() => run(item)}
      >
        <span className="mb-check" aria-hidden="true">
          {item.checked ? '✓' : ''}
        </span>
        <span className="mb-label">
          {item.label}
          {item.badge && (
            <span className="mb-badge" role="img" aria-label={item.badge.label} title={item.badge.label}>
              <Icon name={item.badge.icon} />
            </span>
          )}
        </span>
        {item.shortcut && <span className="mb-shortcut">{formatShortcut(item.shortcut)}</span>}
        {item.submenu && <span className="mb-arrow" aria-hidden="true" />}
        {item.submenu && isOn && (
          <ul role="menu" aria-label={item.label} className="mb-menu is-sub" ref={flipIfNeeded}>
            <CtxList entries={item.submenu} depth={depth + 1} path={path} setPath={setPath} />
          </ul>
        )}
      </li>
    );
  });
  return <>{items}</>;
}

/** Untermenü ragt rechts aus dem Fenster: nach links aufklappen. Gemessen an der Zeile, nicht am (evtl. schon gekippten) Menü. */
function flipIfNeeded(ul: HTMLUListElement | null) {
  const row = ul?.parentElement;
  if (!ul || !row) return;
  ul.classList.toggle('is-flipped', row.getBoundingClientRect().right + ul.offsetWidth > window.innerWidth - 4);
}
