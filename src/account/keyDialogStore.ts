/** Öffnet den Schlüssel-Dialog von überall (`<AccountHost />` zeigt ihn): Einrichten, Entsperren (Freigabe auf anderem Gerät, Passkey), Entsperren mit Wiederherstellungsschlüssel, neuer Wiederherstellungsschlüssel, Kopplung (QR zeigen / Gerät hinzufügen). */
export type KeyDialogMode = 'setup' | 'unlock' | 'recovery' | 'regenerate' | 'pair' | 'approve';
export interface KeyDialogState {
  mode: KeyDialogMode | null;
  /** Warum der Dialog aufgeht (z. B. „Zum Beitreten …“). */
  reason: string | null;
}

// Ein festes Objekt je Zustand (siehe loginStore): sonst Endlos-Render in useSyncExternalStore.
let state: KeyDialogState = { mode: null, reason: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openKeyDialog(mode: KeyDialogMode, why?: string) {
  state = { mode, reason: why ?? null };
  emit();
}

export function closeKeyDialog() {
  if (!state.mode) return;
  state = { mode: null, reason: null };
  emit();
}

export const keyDialogState = () => state;
export function subscribeKeyDialog(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
