import { useSyncExternalStore } from 'react';
import { setActiveStorage, storage } from '..';
import { idbAdapter } from '../idbAdapter';
import { isTauri } from '@/platform';
import { clearFolderLocation, loadFolderLocation, saveFolderLocation, type FolderLocation } from './handleStore';
import { setActiveAppVault } from '../appVaults';
import { folderHasVault, folderIsEmptyOrLinkedTo, openFolderAdapter, type FolderAdapter } from './folderAdapter';
import { handleFs, type VaultFs } from './fs';
import { builtinChosen, rememberVault, setBuiltinChosen, vaultName } from './vaultList';

/**
 * Wo die Notizen liegen. Beim Start entschieden (`initStorage`), danach nur per Neuladen gewechselt –
 * so lesen alle Ansichten und Caches garantiert aus demselben Speicher.
 */
export type VaultState =
  | { kind: 'browser' }
  /** `path` nur in der App (dort ist der Ordner ein Pfad). */
  | { kind: 'folder'; name: string; path?: string }
  /** Ordner gemerkt, aber der Browser will den Zugriff erst bestätigt haben (Klick nötig). */
  | { kind: 'needs-permission'; name: string; path?: string }
  /** Ordner gemerkt, aber nicht mehr lesbar (gelöscht, verschoben, Zugriff verweigert). */
  | { kind: 'error'; name: string; message: string; path?: string }
  /** App: noch kein Vault gewählt – Startbildschirm zeigen. */
  | { kind: 'picker' };

/**
 * Ordner gehen in der App (Tauri) immer, im Browser nur in Chrome/Edge am Desktop; in Firefox und Safari
 * bleibt es beim Browser-Speicher.
 */
export const folderSupported = isTauri || (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function');

let state: VaultState = { kind: 'browser' };
/** Adapter des offenen Ordners (für die Sync-Verknüpfung in `.mitschrift/sync.json`). */
let openFolder: FolderAdapter | null = null;
let pendingHandle: FileSystemDirectoryHandle | null = null;
/** App: gemerkter Pfad, der erst wieder freigegeben werden muss. */
let pendingPath: string | null = null;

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

/** Adapter des offenen Ordner-Vaults; `null` bei App-Speicher. */
export const getFolderAdapter = () => openFolder;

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
  const fs = await fsFor(location);
  const adapter = await openFolderAdapter(fs);
  setActiveStorage(adapter);
  openFolder = adapter;
  adapter.watch();
  // Markdown-Dateien im Ordner (Obsidian-Vault …) im Hintergrund als Notizen übernehmen – die App wartet nicht darauf.
  void import('@/import/vault').then((m) => m.importVaultMarkdown(fs, adapter));
  if (typeof location === 'string') {
    rememberVault(location);
    void setWindowTitle(adapter.folderName);
  }
  setState({ kind: 'folder', name: adapter.folderName, ...(typeof location === 'string' ? { path: location } : {}) });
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
  // App ohne gewählten Vault: Startbildschirm – außer es wurde bewusst der App-Speicher gewählt.
  if (isTauri && typeof location !== 'string' && !builtinChosen()) {
    setState({ kind: 'picker' });
    return state;
  }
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
    // App: Ordner nicht freigegeben (z. B. in der Beta, die Freigaben getrennt von der installierten App merkt).
    if (typeof location === 'string' && (await import('./tauriFs')).isScopeError(err)) {
      pendingPath = location;
      setState({ kind: 'needs-permission', name: locationName(location), path: location });
      return state;
    }
    setState({
      kind: 'error',
      name: locationName(location),
      message: describe(err),
      ...(typeof location === 'string' ? { path: location } : {}),
    });
  }
  return state;
}

/** Klick auf „Zugriff erlauben“: fragt den Browser und öffnet bei Erfolg den Ordner. */
export async function grantAccess(): Promise<VaultState> {
  if (isTauri && pendingPath) {
    const { regrantTauriFolder } = await import('./tauriFs');
    const picked = await regrantTauriFolder(pendingPath);
    if (!picked) return state;
    await saveFolderLocation(picked);
    window.location.reload();
    return state;
  }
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
  /** Schon gewählter Ordner (z. B. aus der Vault-Liste) statt des Dialogs. */
  location?: FolderLocation;
  /** Nur aus dem eingebauten Speicher übernehmen, nicht von Ordner zu Ordner (Vault wechseln). */
  onlyFromBuiltin?: boolean;
}

/** Ordner-Dialog: im Browser die File System Access API, in der App der Dialog des Systems. `null` = abgebrochen. */
async function pickFolder(title?: string): Promise<FolderLocation | null> {
  if (isTauri) {
    const { pickTauriFolder } = await import('./tauriFs');
    return pickTauriFolder(title);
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
  const picked = opts.location ?? (await pickFolder());
  if (!picked) return false;
  const fs = await fsFor(picked);
  // Notizen aus dem aktuell genutzten Speicher (Browser oder bisheriger Ordner) mitnehmen.
  const fromFolder = state.kind === 'folder';
  const skip = fromFolder && opts.onlyFromBuiltin;
  const source = fromFolder ? storage : idbAdapter;
  const dump = skip ? null : await source.dumpAll();
  const count = dump?.notes.length ?? 0;
  if (dump && count > 0) {
    const migrate = await opts.confirmMigration({
      folderName: fs.name,
      folderHasData: await folderHasVault(fs),
      count,
      fromFolder,
    });
    if (migrate === null) return false;
    if (migrate) {
      const target = await openFolderAdapter(fs);
      await target.mergeAll(dump);
    }
  }
  await saveFolderLocation(picked);
  if (isTauri) setBuiltinChosen(false);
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
  if (isTauri) setBuiltinChosen(true);
  window.location.reload();
}

// ---------- Vaults in der App (Tauri) ----------

async function setWindowTitle(name: string) {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().setTitle(`${name} – Mitschrift`);
  } catch {
    // Titel ist Nebensache.
  }
}

/** Fragt beim Wechsel aus dem App-Speicher, ob dessen Notizen mitkommen sollen. */
export type MigrationPrompt = ChooseFolderOptions['confirmMigration'];

/** Vault aus der Liste öffnen (Wechsel ohne Übernahme von Ordner zu Ordner). */
export async function openVault(path: string, confirmMigration: MigrationPrompt) {
  // Aus der Liste, aber für diese App nicht freigegeben: den Ordner einmal im Dialog bestätigen lassen.
  let location = path;
  const { regrantTauriFolder, tauriFolderAllowed } = await import('./tauriFs');
  if (isTauri && !(await tauriFolderAllowed(path))) {
    const picked = await regrantTauriFolder(path);
    if (!picked) return false;
    location = picked;
  }
  return chooseFolder({ location, onlyFromBuiltin: true, confirmMigration });
}

/** Beliebigen Ordner über den Dialog als Vault öffnen. */
export async function openFolderAsVault(confirmMigration: MigrationPrompt) {
  const { pickTauriFolder } = await import('./tauriFs');
  const path = await pickTauriFolder('Ordner als Vault öffnen');
  return path ? openVault(path, confirmMigration) : false;
}

/** Ort für einen neuen Vault wählen; liefert den Pfad des Elternordners. */
export async function pickVaultParent() {
  const { pickTauriFolder } = await import('./tauriFs');
  return pickTauriFolder('Ort für den neuen Vault wählen');
}

/** Legt `parent/name` an und öffnet ihn als Vault. Wirft, wenn dort schon etwas liegt. */
export async function createVault(parent: string, name: string, confirmMigration: MigrationPrompt) {
  const { createTauriFolder } = await import('./tauriFs');
  const path = await createTauriFolder(parent, name);
  return openVault(path, confirmMigration);
}

/** App-Speicher-Vault (eigene IndexedDB) öffnen; wirkt nach dem Neuladen. */
export async function openAppVault(id: string) {
  setActiveAppVault(id);
  await clearFolderLocation();
  if (isTauri) setBuiltinChosen(true);
  window.location.reload();
}

/**
 * Cloud-Vault in einen Ordner laden (Ordner-Dialog; in der App und in Chrome/Edge): Der Ordner muss neu oder leer sein, sonst
 * wird nichts vermischt und die Funktion wirft. Der Ordner bekommt die Sync-Verknüpfung und wird nach dem Neuladen geöffnet;
 * die Notizen kommen dann mit dem ersten Abgleich. Liefert `false`, wenn der Dialog abgebrochen wurde.
 */
export async function openCloudInFolder(spaceId: string): Promise<boolean> {
  const picked = await pickFolder('Neuen oder leeren Ordner für den Cloud-Vault wählen');
  if (!picked) return false;
  const fs = await fsFor(picked);
  if (!(await folderIsEmptyOrLinkedTo(fs, spaceId))) {
    throw new Error(`„${fs.name}“ ist nicht leer. Wähle einen neuen oder leeren Ordner, damit nichts vermischt wird.`);
  }
  const adapter = await openFolderAdapter(fs);
  await adapter.writeSyncLink({ spaceId });
  await saveFolderLocation(picked);
  if (typeof picked === 'string') {
    setBuiltinChosen(false);
    rememberVault(picked, spaceId);
  }
  window.location.reload();
  return true;
}

/** In der App ohne Ordner arbeiten (App-Speicher). */
export function switchToBuiltinStorage() {
  return disconnectFolder(false);
}

export { vaultName };

// Vault-Verwaltung als Overlay in der laufenden App (Menü „Vaults verwalten …“).
let managerOpen = false;
const managerListeners = new Set<() => void>();
export function setVaultManagerOpen(open: boolean) {
  managerOpen = open;
  managerListeners.forEach((l) => l());
}
export function useVaultManagerOpen() {
  return useSyncExternalStore(
    (l) => {
      managerListeners.add(l);
      return () => managerListeners.delete(l);
    },
    () => managerOpen,
  );
}
