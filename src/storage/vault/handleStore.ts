import { openDB } from 'idb';

/**
 * Merkt sich den gewählten Ordner: im Browser das Directory-Handle (lässt sich nur in IndexedDB
 * ablegen, nicht in localStorage), in der App den Pfad. Eigene kleine DB, damit die Notiz-DB kein Upgrade braucht.
 */
export type FolderLocation = FileSystemDirectoryHandle | string;

const dbPromise = openDB('mitschrift-vault', 1, {
  upgrade(db) {
    db.createObjectStore('kv');
  },
});

const KEY = 'folder';

export async function loadFolderLocation(): Promise<FolderLocation | undefined> {
  try {
    return (await (await dbPromise).get('kv', KEY)) as FolderLocation | undefined;
  } catch {
    return undefined;
  }
}

export async function saveFolderLocation(location: FolderLocation) {
  await (await dbPromise).put('kv', location, KEY);
}

export async function clearFolderLocation() {
  await (await dbPromise).delete('kv', KEY);
}
