import { useSyncExternalStore } from 'react';
import { builtinStorageName } from '@/platform';

/**
 * App-Speicher-Vaults: Notizen in IndexedDB, je Vault eine eigene Datenbank. Der Standard-Vault „App-Speicher“ nutzt die
 * Datenbank `mitschrift` wie immer (kein Umzug bestehender Notizen); weitere heißen `mitschrift-v-<ID>`.
 * Das Telefon und der Browser haben nur App-Speicher – so lassen sich auch dort mehrere (z. B. Cloud-)Vaults führen.
 *
 * Welcher Vault offen ist, steht in `ACTIVE_KEY` und gilt ab dem nächsten Neuladen (wie beim Wechsel zwischen Ordnern).
 */
export interface AppVaultInfo {
  id: string;
  name: string;
  createdAt: number;
}

export const DEFAULT_APP_VAULT = 'default';
const LIST_KEY = 'mitschrift.appVaults';
const ACTIVE_KEY = 'mitschrift.activeAppVault';
/** Name der Datenbank des Standard-Vaults – siehe `idbAdapter.ts`. */
const DEFAULT_DB = 'mitschrift';

const store = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Name der IndexedDB eines App-Speicher-Vaults. */
export const dbNameFor = (id: string) => (id === DEFAULT_APP_VAULT ? DEFAULT_DB : `mitschrift-v-${id}`);

const listeners = new Set<() => void>();
let cache: AppVaultInfo[] | null = null;

/** Gespeichert sind nur umbenannte Standard-Vaults und zusätzliche Vaults; der Standard-Vault steht immer vorn. */
function read(): AppVaultInfo[] {
  if (cache) return cache;
  let saved: AppVaultInfo[] = [];
  try {
    const data = JSON.parse(store()?.getItem(LIST_KEY) ?? '[]') as unknown;
    if (Array.isArray(data)) saved = data.filter((v): v is AppVaultInfo => typeof v?.id === 'string' && typeof v?.name === 'string');
  } catch {
    /* kaputt: wie leer */
  }
  const def = saved.find((v) => v.id === DEFAULT_APP_VAULT) ?? { id: DEFAULT_APP_VAULT, name: builtinStorageName, createdAt: 0 };
  cache = [def, ...saved.filter((v) => v.id !== DEFAULT_APP_VAULT).sort((a, b) => a.createdAt - b.createdAt)];
  return cache;
}

function write(list: AppVaultInfo[]) {
  cache = list;
  store()?.setItem(LIST_KEY, JSON.stringify(list));
  listeners.forEach((l) => l());
}

/** Nur für Tests: Zwischenspeicher verwerfen (der localStorage wurde von außen geändert). */
export function resetAppVaultCache() {
  cache = null;
}

export const listAppVaults = () => read();
export const getAppVault = (id: string) => read().find((v) => v.id === id);

export function useAppVaults() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
  );
}

export function activeAppVaultId(): string {
  const id = store()?.getItem(ACTIVE_KEY);
  return id && getAppVault(id) ? id : DEFAULT_APP_VAULT;
}

/** Name der Datenbank des gerade gewählten App-Speicher-Vaults. */
export const activeDbName = () => dbNameFor(activeAppVaultId());

/** Wählt den App-Speicher-Vault, der nach dem nächsten Neuladen offen ist. */
export function setActiveAppVault(id: string) {
  if (!getAppVault(id)) throw new Error('Diesen App-Speicher gibt es nicht.');
  store()?.setItem(ACTIVE_KEY, id);
}

const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ').slice(0, 80);

/** Neuen (leeren) App-Speicher-Vault anlegen. Die Datenbank entsteht beim ersten Öffnen. */
export function createAppVault(name: string): AppVaultInfo {
  const clean = cleanName(name);
  if (!clean) throw new Error('Gib dem Vault einen Namen.');
  const info = { id: crypto.randomUUID(), name: clean, createdAt: Date.now() };
  write([...read(), info]);
  return info;
}

export function renameAppVault(id: string, name: string) {
  const clean = cleanName(name);
  if (!clean) throw new Error('Gib dem Vault einen Namen.');
  if (!getAppVault(id)) return;
  write(read().map((v) => (v.id === id ? { ...v, name: clean } : v)));
}

/**
 * Entfernt den Vault und löscht seine Datenbank samt aller Notizen auf diesem Gerät.
 * Den Standard-Vault und den gerade offenen gibt es nicht zum Entfernen.
 */
export async function removeAppVault(id: string): Promise<void> {
  if (id === DEFAULT_APP_VAULT) throw new Error('Den Standard-App-Speicher kannst du nicht entfernen.');
  if (id === activeAppVaultId()) throw new Error('Dieser Vault ist gerade offen. Wechsle erst zu einem anderen.');
  // Den Eintrag erst entfernen, wenn die Datenbank wirklich gelöscht ist – sonst bliebe ein „Geister-Vault“ ohne Verwaltung zurück
  // (oder, umgekehrt, die Notizen lägen noch da, während der Vault aus der Liste verschwunden ist).
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(dbNameFor(id));
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Löschen fehlgeschlagen'));
    // Ein anderer Tab hält die Datenbank noch offen: Der Vault bleibt in der Liste, bis das Löschen wirklich durch ist.
    req.onblocked = () => reject(new Error('Dieser Vault ist noch in einem anderen Tab oder Fenster geöffnet. Schließe die anderen Tabs von Mitschrift und versuche es dann noch einmal.'));
  });
  write(read().filter((v) => v.id !== id));
}
