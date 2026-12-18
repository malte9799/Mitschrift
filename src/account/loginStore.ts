import { allowSessionQuery } from './sessionGate';

/** Kleiner Speicher, um den Anmelde-Dialog von überall zu öffnen (`<AccountHost />` zeigt ihn). */
// Ein festes Objekt je Zustand: useSyncExternalStore vergleicht per Identität, ein neues Objekt bei jedem Lesen
// gäbe eine Endlos-Render-Schleife.
let state: { open: boolean; reason: string | null } = { open: false, reason: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openLogin(why?: string) {
  allowSessionQuery();
  state = { open: true, reason: why ?? null };
  emit();
}

export function closeLogin() {
  if (!state.open) return;
  state = { open: false, reason: null };
  emit();
}

export const loginState = () => state;
export function subscribeLogin(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
