/** Was der Ordner-Dialog tun soll: `path` bearbeitet einen Ordner, sonst entsteht ein neuer in `parent`. */
export interface FolderDialogRequest {
  path?: string;
  parent?: string | null;
  /** Diese Notizen gleich in den neuen Ordner legen. */
  moveNotes?: string[];
}

let current: FolderDialogRequest | null = null;
const listeners = new Set<() => void>();

export function openFolderDialog(req: FolderDialogRequest | null) {
  current = req;
  listeners.forEach((l) => l());
}

export const folderDialogRequest = () => current;
export function subscribeFolderDialog(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}
