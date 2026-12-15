import { useSyncExternalStore } from 'react';

/**
 * Offene Tabs und geteilte Ansicht. Ohne Tabs gibt es keine Leiste (eine Notiz = die Seite selbst);
 * sobald eine zweite Notiz „in neuem Tab“ geöffnet wird, erscheinen die Tabs. Ein normaler Klick auf eine
 * andere Notiz ersetzt den aktiven Tab – wie ein Link im Browser.
 */
interface TabState {
  tabs: string[];
  /** Der Tab, der gerade die Notiz im Hauptbereich zeigt. */
  active: string | null;
  /** Zweite Notiz rechts neben der aktuellen. */
  split: string | null;
}

const KEY = 'mitschrift.tabs';
const EMPTY: TabState = { tabs: [], active: null, split: null };

function load(): TabState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<TabState> | null;
    if (!v) return EMPTY;
    const tabs = Array.isArray(v.tabs) ? v.tabs.filter((t): t is string => typeof t === 'string') : [];
    return { tabs: tabs.length > 1 ? tabs : [], active: tabs.length > 1 && v.active && tabs.includes(v.active) ? v.active : null, split: typeof v.split === 'string' ? v.split : null };
  } catch {
    return EMPTY;
  }
}

let state: TabState = load();
const listeners = new Set<() => void>();

function set(next: TabState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignorieren */
  }
  for (const l of listeners) l();
}

export function useTabs(): TabState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Die Seite zeigt jetzt diese Notiz: aktiver Tab folgt, oder – bei einem Link im selben Tab – ersetzt dessen Notiz. */
export function visitNote(id: string) {
  if (state.tabs.length === 0) return;
  if (state.tabs.includes(id)) {
    if (state.active !== id) set({ ...state, active: id });
    return;
  }
  const at = state.active ? state.tabs.indexOf(state.active) : -1;
  const tabs = at >= 0 ? state.tabs.map((t, i) => (i === at ? id : t)) : [...state.tabs, id];
  set({ ...state, tabs, active: id });
}

/** Öffnet `id` in einem neuen Tab; `current` (die gerade offene Notiz) wird dabei selbst zum ersten Tab. Gibt `id` zurück. */
export function openInNewTab(id: string, current: string | null): string {
  let tabs = state.tabs;
  if (tabs.length === 0 && current) tabs = [current];
  if (!tabs.includes(id)) tabs = [...tabs, id];
  set({ ...state, tabs: tabs.length > 1 ? tabs : [], active: id });
  return id;
}

/** Schließt einen Tab; gibt die Notiz zurück, zu der gewechselt werden soll (oder `null`, wenn der aktive Tab bleibt). */
export function closeTab(id: string): string | null {
  const at = state.tabs.indexOf(id);
  if (at < 0) return null;
  const tabs = state.tabs.filter((t) => t !== id);
  const wasActive = state.active === id;
  const next = wasActive ? tabs[Math.min(at, tabs.length - 1)] ?? null : null;
  if (tabs.length <= 1) {
    // Ein einzelner Tab ist keine Tab-Leiste: zurück zur normalen Ansicht.
    set({ ...state, tabs: [], active: null });
    return wasActive ? tabs[0] ?? null : null;
  }
  set({ ...state, tabs, active: wasActive ? next : state.active });
  return next;
}

export function setSplit(id: string | null) {
  if (state.split !== id) set({ ...state, split: id });
}

/** Entfernt gelöschte Notizen aus Tabs und Teilung. */
export function pruneTabs(existing: Set<string>) {
  const tabs = state.tabs.filter((t) => existing.has(t));
  const split = state.split && existing.has(state.split) ? state.split : null;
  if (tabs.length === state.tabs.length && split === state.split) return;
  set({ tabs: tabs.length > 1 ? tabs : [], active: state.active && tabs.includes(state.active) && tabs.length > 1 ? state.active : null, split });
}

/** Welche Seite (Hauptbereich oder rechts) gerade bedient wird – bestimmt, wem Menü und Kürzel gehören. */
let pane: 'main' | 'split' = 'main';
const paneListeners = new Set<() => void>();
export function setActivePane(p: 'main' | 'split') {
  if (pane === p) return;
  pane = p;
  for (const l of paneListeners) l();
}
export function useActivePane() {
  return useSyncExternalStore(
    (l) => {
      paneListeners.add(l);
      return () => paneListeners.delete(l);
    },
    () => pane,
  );
}
