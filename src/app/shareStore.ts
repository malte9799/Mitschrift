import { useSyncExternalStore } from 'react';

/**
 * „Teilen“ von außen öffnen (Menüleiste, Kontextmenü): Die Notizseite hört mit und öffnet das Popover an ihrem Knopf.
 * `at` unterscheidet mehrere Anfragen für dieselbe Notiz.
 */
let request: { noteId: string; at: number } | null = null;
const listeners = new Set<() => void>();

export function requestShare(noteId: string) {
  request = { noteId, at: Date.now() };
  listeners.forEach((l) => l());
}
export const clearShareRequest = () => {
  request = null;
};
export const useShareRequest = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => request,
  );
