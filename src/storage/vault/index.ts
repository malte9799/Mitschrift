import { useSyncExternalStore } from 'react';
import { setActiveStorage, storage } from '..';
import { idbAdapter } from '../idbAdapter';
import { isTauri } from '@/platform';
import { clearFolderLocation, loadFolderLocation, saveFolderLocation, type FolderLocation } from './handleStore';
import { folderHasVault, openFolderAdapter } from './folderAdapter';
import { handleFs, type VaultFs } from './fs';

/**
 * Wo die Notizen liegen. Beim Start entschieden (`initStorage`), danach nur per Neuladen gewechselt –
 * so lesen alle Ansichten und Caches garantiert aus demselben Speicher.
 */
export type VaultState =
  | { kind: 'browser' }
  | { kind: 'folder'; name: string }
  /** Ordner gemerkt, aber der Browser will den Zugriff erst bestätigt haben (Klick nötig). */
  | { kind: 'needs-permission'; name: string }
  /** Ordner gemerkt, aber nicht mehr lesbar (gelöscht, verschoben, Zugriff verweigert). */
  | { kind: 'error'; name: string; message: string };

/**
 * Ordner gehen in der App (Tauri) immer, im Browser nur in Chrome/Edge am Desktop; in Firefox und Safari
 * bleibt es beim Browser-Speicher.
 */
export const folderSupported = isTauri || (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function');

let state: VaultState = { kind: 'browser' };
let pendingHandle: FileSystemDirectoryHandle | null = null;

/** Dateizugriff für einen gemerkten Ordner: Handle (Browser) oder Pfad (App, Modul erst bei Bedarf laden). */
async function fsFor(location: FolderLocation): Promise<VaultFs> {
  if (typeof location !== 'string') return handleFs(location);
  const { tauriFs } = await import('./tauriFs');
  return tauriFs(location);
}

const locationName = (location: FolderLocation) =>
  typeof location === 'string' ? (location.split(/[\\/]/).filter(Boolean).pop() ?? location) : location.name;
const listeners = new Set<() => void>();

function setState(next: VaultState) {
  state = next;
  for (const l of listeners) l();
}

/** Aktueller Speicherort, außerhalb von React. */
export function getVaultState(): VaultState {
  return state;
}

export function useVaultState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

async function activate(location: FolderLocation) {
  const adapter = await openFolderAdapter(await fsFor(location));
  setActiveStorage(adapter);
  adapter.watch();
  setState({ kind: 'folder', name: adapter.folderName });
}

function describe(err: unknown) {
  if (err instanceof DOMException && err.name === 'NotFoundError') return 'Der Ordner wurde nicht gefunden – vielleicht verschoben, umbenannt oder gelöscht.';
  if (err instanceof DOMException && err.name === 'NotAllowedError') return 'Der Zugriff auf den Ordner wurde verweigert.';
  return err instanceof Error ? err.message : String(err);
}

/** Vor dem ersten Rendern aufrufen: öffnet den gemerkten Ordner, falls es einen gibt und der Zugriff steht. */
export async function initStorage(): Promise<VaultState> {
  if (!folderSupported) return state;
  const location = await loadFolderLocation();
  // Ein Browser-Handle in der App (oder ein Pfad im Browser) taugt nicht – dann wie ohne Ordner starten.
  if (!location || (typeof location === 'string') !== isTauri) return state;
  try {
    if (typeof location !== 'string') {
      pendingHandle = location;
      const perm = (await location.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
      if (perm !== 'granted') {
        setState({ kind: 'needs-permission', name: location.name });
        return state;
      }
    }
    await activate(location);
  } catch (err) {
    console.error(err);
    setState({ kind: 'error', name: locationName(location), message: describe(err) });
  }
  return state;
}

/** Klick auf „Zugriff erlauben“: fragt den Browser und öffnet bei Erfolg den Ordner. */
export async function grantAccess(): Promise<VaultState> {
  const handle = pendingHandle;
  if (!handle) return state;
  try {
    const perm = (await handle.requestPermission?.({ mode: 'readwrite' })) ?? 'granted';
    if (perm !== 'granted') {
      setState({ kind: 'needs-permission', name: handle.name });
      return state;
    }
    await activate(handle);
  } catch (err) {
    console.error(err);
    setState({ kind: 'error', name: handle.name, message: describe(err) });
  }
  return state;
}

export interface ChooseFolderOptions {
  /**
   * Fragt, ob die bisherigen Notizen in den neuen Ordner übernommen werden sollen.
   * `false` = nicht übernehmen; `null` = ganz abbrechen.
   */
  confirmMigration(info: { folderName: string; folderHasData: boolean; count: number; fromFolder: boolean }): Promise<boolean | null>;
}

/** Ordner-Dialog: im Browser die File System Access API, in der App der Dialog des Systems. `null` = abgebrochen. */
async function pickFolder(): Promise<FolderLocation | null> {
  if (isTauri) {
    const { pickTauriFolder } = await import('./tauriFs');
    return pickTauriFolder();
  }
  if (!window.showDirectoryPicker) return null;
  try {
    return await window.showDirectoryPicker({ id: 'mitschrift', mode: 'readwrite', startIn: 'documents' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

/**
 * Ordner wählen (muss aus einem Klick heraus aufgerufen werden), bisherige Daten auf Wunsch hinein
 * übernehmen und den Ordner merken. Danach lädt die App neu. Liefert `false`, wenn abgebrochen.
 */
export async function chooseFolder(opts: ChooseFolderOptions): Promise<boolean> {
  const picked = await pickFolder();
  if (!picked) return false;
  const fs = await fsFor(picked);
  // Notizen aus dem aktuell genutzten Speicher (Browser oder bisheriger Ordner) mitnehmen.
  const source = state.kind === 'folder' ? storage : idbAdapter;
  const dump = await source.dumpAll();
  const count = dump.notes.length;
  if (count > 0) {
    const migrate = await opts.confirmMigration({
      folderName: fs.name,
      folderHasData: await folderHasVault(fs),
      count,
      fromFolder: state.kind === 'folder',
    });
    if (migrate === null) return false;
    if (migrate) {
      const target = await openFolderAdapter(fs);
      await target.mergeAll(dump);
    }
  }
  await saveFolderLocation(picked);
  window.location.reload();
  return true;
}

/**
 * Ordner trennen: Die App nutzt wieder den Browser-Speicher. Die Dateien bleiben im Ordner;
 * auf Wunsch werden die Notizen vorher in den Browser übernommen.
 */
export async function disconnectFolder(copyToBrowser: boolean) {
  if (copyToBrowser && state.kind === 'folder') await idbAdapter.mergeAll(await storage.dumpAll());
  await clearFolderLocation();
  window.location.reload();
}
