import { useSyncExternalStore } from 'react';

/**
 * App (Tauri): Liste der bekannten Vaults (Ordner), zuletzt geöffnete zuerst – wie der Vault-Wechsler in Obsidian.
 * Liegt im localStorage der App; der *aktuell* offene Vault steht zusätzlich in handleStore.
 */
export interface VaultEntry {
  path: string;
  lastOpened: number;
  /** Sync-Bereich dieses Vaults (Cloud-Symbol in der Liste); die maßgebliche Verknüpfung liegt im Ordner (`.mitschrift/sync.json`). */
  spaceId?: string;
}

const KEY = 'mitschrift.vaults';
/** Ohne Ordner arbeiten (App-Speicher) wurde bewusst gewählt – dann kein Startbildschirm. */
const BUILTIN_KEY = 'mitschrift.useBuiltin';

const listeners = new Set<() => void>();
let cache: VaultEntry[] | null = null;

function read(): VaultEntry[] {
  if (cache) return cache;
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    cache = Array.isArray(data) ? data.filter((v): v is VaultEntry => typeof v?.path === 'string') : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(list: VaultEntry[]) {
  cache = [...list].sort((a, b) => b.lastOpened - a.lastOpened);
  localStorage.setItem(KEY, JSON.stringify(cache));
  listeners.forEach((l) => l());
}

export function listVaults() {
  return read();
}

export function useVaultList() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
  );
}

/** Vault (neu) in die Liste aufnehmen bzw. als zuletzt geöffnet markieren. */
export function rememberVault(path: string, spaceId?: string | null) {
  const prev = read().find((v) => v.path === path);
  const space = spaceId === undefined ? prev?.spaceId : (spaceId ?? undefined);
  write([{ path, lastOpened: Date.now(), ...(space ? { spaceId: space } : {}) }, ...read().filter((v) => v.path !== path)]);
}

/** Merkt (oder löscht mit `null`) den Sync-Bereich eines Vaults in der Liste, ohne ihn als „zuletzt geöffnet“ zu markieren. */
export function setVaultSpace(path: string, spaceId: string | null) {
  const list = read();
  if (!list.some((v) => v.path === path)) return;
  write(list.map((v) => (v.path === path ? { path: v.path, lastOpened: v.lastOpened, ...(spaceId ? { spaceId } : {}) } : v)));
}

/** Nur aus der Liste nehmen – der Ordner selbst bleibt unverändert. */
export function forgetVault(path: string) {
  write(read().filter((v) => v.path !== path));
}

export const builtinChosen = () => localStorage.getItem(BUILTIN_KEY) === '1';
export const setBuiltinChosen = (on: boolean) => (on ? localStorage.setItem(BUILTIN_KEY, '1') : localStorage.removeItem(BUILTIN_KEY));

/** Letzter Teil eines Pfads = Name des Vaults. */
export const vaultName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
