import { useSyncExternalStore } from 'react';

/** Stand des automatischen Imports beim Öffnen eines Ordners (Obsidian-Vault o. Ä.); `null` = es läuft keiner. */
export interface VaultImportProgress {
  phase: 'scan' | 'import' | 'pdf';
  done: number;
  total: number;
}

let state: VaultImportProgress | null = null;
const listeners = new Set<() => void>();

export function setVaultImportProgress(next: VaultImportProgress | null) {
  state = next;
  for (const l of listeners) l();
}

export function useVaultImportProgress() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
