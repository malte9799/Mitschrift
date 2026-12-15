import { Menu, Submenu, type MenuItemOptions, type PredefinedMenuItemOptions, type SubmenuOptions, type CheckMenuItemOptions } from '@tauri-apps/api/menu';

/**
 * Native Menüleiste (macOS) aus denselben Menüdaten wie die eigene Leiste im Browser. Die App ruft
 * {@link syncNativeMenu} bei jedem Rendern auf; neu gebaut wird nur, wenn sich etwas Sichtbares geändert hat
 * (Text, Häkchen, ausgegraut …), gebündelt und leicht verzögert.
 *
 * Ein Klick landet über `run(ref)` wieder bei der App, die den Eintrag in ihren *aktuellen* Menüdaten
 * nachschlägt – so arbeitet er immer mit dem neuesten Zustand, auch wenn das Menü noch nicht neu gebaut ist.
 */

export interface NativeEntry {
  type?: 'item' | 'separator';
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  submenu?: NativeEntry[];
  /** Systemeintrag (Kopieren, Einsetzen …) statt eigener Aktion – nötig, damit diese Kürzel im WebView gehen. */
  predefined?: PredefinedMenuItemOptions['item'];
  /** Wohin ein Klick geht: Pfad des Eintrags in den Menüdaten der App (dort nachgeschlagen). */
  ref?: number[];
}

export interface NativeMenu {
  label: string;
  items: NativeEntry[];
}

/**
 * Kürzel, die nicht ins native Menü dürfen: Ihre Bedeutung hängt davon ab, was gerade markiert ist
 * (⌘B = Seitenleiste *oder* fett, ⇧⌘B = Block-Leiste *oder* Zitat). Die Seite behandelt sie selbst.
 */
export const NATIVE_SKIP = new Set(['⌘B', '⇧⌘B']);

const KEYS: Record<string, string> = { '+': 'Equal', '−': 'Minus', '-': 'Minus', ',': 'Comma', '.': 'Period', '/': 'Slash' };

/** „⇧⌥⌘N“ → „Shift+Alt+Cmd+N“. Unbekanntes liefert `undefined` (dann ohne Kürzel). */
export function toAccelerator(shortcut: string | undefined): string | undefined {
  if (!shortcut || NATIVE_SKIP.has(shortcut)) return undefined;
  const mods: string[] = [];
  let rest = shortcut;
  const take: [string, string][] = [
    ['⌃', 'Ctrl'],
    ['⌥', 'Alt'],
    ['⇧', 'Shift'],
    ['⌘', 'Cmd'],
  ];
  for (;;) {
    const hit = take.find(([sym]) => rest.startsWith(sym));
    if (!hit) break;
    mods.push(hit[1]);
    rest = rest.slice(hit[0].length);
  }
  if (!rest) return undefined;
  const key = KEYS[rest] ?? (/^[A-Za-z0-9]$/.test(rest) ? rest.toUpperCase() : undefined);
  if (!key) return undefined;
  // „⌘+“ wird zu Cmd+Equal: Das Plus liegt auf der =-Taste, wie in jeder Mac-App.
  return [...mods, key].join('+');
}

type Opt = MenuItemOptions | CheckMenuItemOptions | SubmenuOptions | PredefinedMenuItemOptions;

function build(entries: NativeEntry[], run: (path: number[]) => void): Opt[] {
  return entries.map((e): Opt => {
    if (e.type === 'separator') return { item: 'Separator' };
    if (e.predefined) return { item: e.predefined, ...(e.label ? { text: e.label } : {}) };
    const text = e.label ?? '';
    if (e.submenu) return { text, enabled: !e.disabled, items: build(e.submenu, run) } as SubmenuOptions;
    const ref = e.ref;
    const base: MenuItemOptions = {
      text,
      enabled: !e.disabled && !!ref,
      accelerator: toAccelerator(e.shortcut),
      action: () => ref && run(ref),
    };
    return e.checked !== undefined ? ({ ...base, checked: e.checked } as CheckMenuItemOptions) : base;
  });
}

/** Titel der Menüs, die macOS besonders behandelt (s. unten). */
export const HELP_MENU = 'Hilfe';
export const WINDOW_MENU = 'Fenster';

let lastSignature = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let current: Menu | null = null;
let building = Promise.resolve();

/** Baut das native Menü neu, wenn sich die Menüdaten sichtbar geändert haben. */
export function syncNativeMenu(menus: NativeMenu[], run: (path: number[]) => void) {
  const signature = JSON.stringify(menus);
  if (signature === lastSignature) return;
  lastSignature = signature;
  clearTimeout(timer);
  timer = setTimeout(() => {
    building = building.then(async () => {
      try {
        const menu = await Menu.new({ items: menus.map((m) => ({ text: m.label, items: build(m.items, run) }) as SubmenuOptions) });
        await menu.setAsAppMenu();
        // Als Hilfe- und Fenster-Menü der App anmelden: macOS setzt dann das Suchfeld (sucht in allen Menüs)
        // ins Hilfe-Menü und die offenen Fenster ins Fenster-Menü.
        for (const item of await menu.items()) {
          if (!(item instanceof Submenu)) continue;
          const text = await item.text();
          if (text === HELP_MENU) await item.setAsHelpMenuForNSApp();
          else if (text === WINDOW_MENU) await item.setAsWindowsMenuForNSApp();
        }
        const old = current;
        current = menu;
        await old?.close();
      } catch (err) {
        console.warn('Mitschrift: Menüleiste konnte nicht gesetzt werden', err);
      }
    });
  }, 120);
}
