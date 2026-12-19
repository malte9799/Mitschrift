import { useSyncExternalStore } from 'react';

/** Was die beiden Seitenleisten gerade zeigen – gewählt über die Pfeile neben ihren Knöpfen. */
export interface ShellView {
  /** Linke Leiste: Liste der Dokumente oder Gliederung des offenen Dokuments. */
  left: 'list' | 'outline';
  /** Wie die linke Leiste Dokumente ordnet: in Ordnern oder als eine Liste mit allen Dokumenten. */
  docs: 'folders' | 'all';
  /** Rechte Leiste: Blöcke & Format oder die Kommentare des Dokuments. */
  right: 'inspector' | 'comments';
  /** Ausgeblendete Menüzeilen (Pfade), über „Anpassen“. */
  hidden: string[];
}

const KEY = 'mitschrift.shell';
const defaults: ShellView = { left: 'list', docs: 'folders', right: 'inspector', hidden: [] };

let state: ShellView = defaults;
try {
  state = { ...defaults, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ShellView>) };
} catch {
  /* kaputter Stand: Vorgaben */
}
const listeners = new Set<() => void>();

export function setShellView(patch: Partial<ShellView>) {
  state = { ...state, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignorieren */
  }
  for (const l of listeners) l();
}

export function useShellView() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
