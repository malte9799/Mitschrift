import { useSyncExternalStore } from 'react';

/** Fokus-Modus: Oberfläche ausblenden, nur der Text bleibt. Ein/Aus gilt nur für diese Sitzung, die Optionen bleiben. */
export interface FocusState {
  on: boolean;
  /** Alles außer dem aktuellen Absatz abdunkeln. */
  dim: boolean;
  /** Die Zeile mit dem Cursor bleibt in der Mitte des Fensters. */
  typewriter: boolean;
}

const KEY = 'mitschrift.focus';
function loadPrefs(): Pick<FocusState, 'dim' | 'typewriter'> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<FocusState>;
    return { dim: v.dim ?? true, typewriter: v.typewriter ?? true };
  } catch {
    return { dim: true, typewriter: true };
  }
}

let state: FocusState = { on: false, ...loadPrefs() };
const listeners = new Set<() => void>();

function set(next: FocusState) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify({ dim: next.dim, typewriter: next.typewriter }));
  } catch {
    /* ignorieren */
  }
  for (const l of listeners) l();
}

export const getFocus = () => state;
export const setFocusOn = (on: boolean) => state.on !== on && set({ ...state, on });
export const toggleFocus = () => set({ ...state, on: !state.on });
export const toggleFocusDim = () => set({ ...state, dim: !state.dim });
export const toggleFocusTypewriter = () => set({ ...state, typewriter: !state.typewriter });
export const subscribeFocus = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useFocus(): FocusState {
  return useSyncExternalStore(subscribeFocus, () => state);
}
