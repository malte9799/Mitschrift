import { useSyncExternalStore } from 'react';

/**
 * Offene Tabs und geteilte Ansicht. Tabs gibt es nur für Dokumente (Pfad `/n/<id>`); alle anderen
 * Ansichten (Alle Dokumente, Aufgaben, Kalender …) teilen sich den festen Home-Platz davor. Ein normaler Klick
 * ersetzt den Inhalt des aktiven Tabs – wie ein Link im Browser.
 */
interface TabState {
  tabs: string[];
  active: string | null;
  /** Zweite Notiz (ID) rechts neben der aktuellen. */
  split: string | null;
}

const KEY = 'mitschrift.tabs';
/** Die Startansicht. */
export const HOME = '/';
export const isDoc = (path: string) => path.startsWith('/n/');
const EMPTY: TabState = { tabs: [], active: null, split: null };

function load(): TabState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<TabState> | null;
    if (!v) return EMPTY;
    // Ältere Stände speicherten Notiz-IDs statt Pfaden.
    const path = (t: string) => (t.startsWith('/') ? t : `/n/${t}`);
    const tabs = Array.isArray(v.tabs) ? v.tabs.filter((t): t is string => typeof t === 'string').map(path).filter(isDoc) : [];
    const active = typeof v.active === 'string' && tabs.includes(path(v.active)) ? path(v.active) : null;
    return { tabs, active, split: typeof v.split === 'string' ? v.split : null };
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

/** Die App zeigt jetzt diesen Pfad: vorhandener Tab wird aktiv, sonst übernimmt ihn der aktive Tab. */
export function visit(path: string) {
  // Ein Abstecher zu Home lässt den aktiven Tab stehen: das nächste Dokument öffnet sich wieder dort.
  if (!isDoc(path)) return;
  if (state.tabs.includes(path)) {
    if (state.active !== path) set({ ...state, active: path });
    return;
  }
  const at = state.active ? state.tabs.indexOf(state.active) : -1;
  const tabs = at >= 0 ? state.tabs.map((t, i) => (i === at ? path : t)) : [...state.tabs, path];
  set({ ...state, tabs, active: path });
}

/** Öffnet `path` in einem neuen Tab (`current` bleibt in seinem). Gibt `path` zurück. */
export function openInNewTab(path: string, current: string): string {
  let tabs = !isDoc(current) || state.tabs.includes(current) ? state.tabs : [...state.tabs, current];
  if (!tabs.includes(path)) tabs = [...tabs, path];
  set({ ...state, tabs, active: path });
  return path;
}

/** Schließt einen Tab; gibt den Pfad zurück, zu dem gewechselt werden soll (`null`: man bleibt, wo man ist). */
export function closeTab(path: string, current: string, home: string): string | null {
  const at = state.tabs.indexOf(path);
  if (at < 0) return null;
  const tabs = state.tabs.filter((t) => t !== path);
  const neighbor = tabs[Math.min(at, tabs.length - 1)] ?? null;
  set({ ...state, tabs, active: state.active === path ? neighbor : state.active });
  return path === current ? (neighbor ?? home) : null;
}

export function setSplit(id: string | null) {
  if (state.split !== id) set({ ...state, split: id });
}

/** Entfernt gelöschte Notizen aus Tabs und Teilung. `existing` sind die IDs aller vorhandenen Notizen. */
export function pruneTabs(existing: Set<string>) {
  const tabs = state.tabs.filter((t) => existing.has(t.slice(3)));
  const split = state.split && existing.has(state.split) ? state.split : null;
  if (tabs.length === state.tabs.length && split === state.split) return;
  set({ tabs, active: state.active && tabs.includes(state.active) ? state.active : null, split });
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
