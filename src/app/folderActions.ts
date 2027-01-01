import { storage, type FolderDef, type Note } from '@/storage';
import { notifyFoldersChanged } from '@/hooks/useFolders';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { CTX_SEP, type CtxEntry } from '@/ui/contextMenu';
import { allFolders, findFolder, folderLabel, folderLevels, folderName, folderOf, isInFolder, joinFolder, parentFolder, rewriteFolder } from './folders';
import { openFolderDialog } from './folderDialogStore';

async function saveList(list: FolderDef[]) {
  // Je Pfad ein Eintrag; der erste gewinnt (beim Zusammenlegen der schon vorhandene Ordner).
  await storage.saveFolders([...new Map([...list].reverse().map((f) => [f.path, f])).values()].reverse());
  notifyFoldersChanged();
}

/** Trägt einen Ordner fest ein, damit er stehen bleibt, wenn seine letzte Notiz ihn verlässt. */
export async function keepFolder(path: string | null | undefined) {
  if (!path) return;
  const list = await storage.listFolders();
  const missing = folderLevels(path).filter((p) => !list.some((f) => f.path === p));
  if (missing.length) await saveList([...list, ...missing.map((p) => ({ path: p }))]);
}

/** Gibt es den Ordner schon (Groß-/Kleinschreibung egal)? */
async function existing(path: string): Promise<string | undefined> {
  return findFolder(allFolders(await storage.listNotes(), (await storage.listFolders()).map((f) => f.path)), path);
}

/** Legt einen Ordner an; `false`, wenn es ihn schon gibt. */
export async function createFolder(def: FolderDef): Promise<boolean> {
  if (await existing(def.path)) return false;
  await saveList([...(await storage.listFolders()), def]);
  return true;
}

/** Schreibt Pfade um: in der Liste und in allen Notizen (auch im Papierkorb liegende kehren sonst in den alten Ordner zurück – das ist in Ordnung). */
async function rewritePaths(list: FolderDef[], map: (path: string) => string | null) {
  await saveList(list.flatMap((f) => {
    const path = map(f.path);
    return path ? [{ ...f, path }] : [];
  }));
  for (const n of await storage.listNotes()) {
    if (!n.folder) continue;
    const folder = map(n.folder);
    if (folder !== n.folder) await storage.updateNote(n.id, { folder });
  }
  notifyNotesChanged();
}

/** Ändert Aussehen und/oder Pfad eines Ordners (samt Inhalt); `false`, wenn am Ziel schon ein anderer Ordner liegt. */
export async function updateFolder(from: string, def: FolderDef): Promise<boolean> {
  if (def.path !== from) {
    const hit = await existing(def.path);
    if ((hit && hit !== from) || (def.path !== from && isInFolder(def.path, from))) return false;
  }
  const list = await storage.listFolders();
  const at = list.findIndex((f) => f.path === from);
  const next = { ...def, path: from };
  const updated = at < 0 ? [...list, next] : list.map((f, i) => (i === at ? next : f));
  if (def.path === from) await saveList(updated);
  else await rewritePaths(updated, (p) => rewriteFolder(p, from, def.path));
  return true;
}

/** Verschiebt einen Ordner in einen anderen (`null` = oberste Ebene). */
export async function moveFolder(path: string, parent: string | null) {
  const target = joinFolder(parent, folderName(path));
  if (target === path) return;
  const def = (await storage.listFolders()).find((f) => f.path === path);
  await keepFolder(parentFolder(path));
  if (!(await updateFolder(path, { ...def, path: target }))) await alertDialog(`Dort gibt es schon einen Ordner „${folderName(path)}“.`);
}

/** Löst einen Ordner auf: Notizen und Unterordner rücken eine Ebene nach oben, gelöscht wird nur der Ordner selbst. */
export async function deleteFolder(path: string) {
  const parent = parentFolder(path);
  const notes = await storage.listNotes();
  const list = await storage.listFolders();
  const filled = notes.some((n) => isInFolder(n.folder, path)) || list.some((f) => f.path !== path && isInFolder(f.path, path));
  if (filled) {
    const where = parent ? `nach „${folderName(parent)}“` : 'nach „Unsortiert“ (Unterordner auf die oberste Ebene)';
    if (!(await confirmDialog(`Ordner „${folderName(path)}“ löschen? Sein Inhalt bleibt erhalten und rückt ${where}.`, { confirmLabel: 'Ordner löschen', danger: true, preselect: true }))) return;
  }
  await rewritePaths(
    list.filter((f) => f.path !== path),
    (p) => (p === path ? parent : isInFolder(p, path) ? joinFolder(parent, p.slice(path.length + 1)) : p),
  );
}

/** Legt eine Notiz in einen Ordner (`null` = Unsortiert). Eine Unterseite wird dabei zur eigenständigen Notiz. */
export async function moveNoteToFolder(id: string, folder: string | null) {
  const note = await storage.getNote(id);
  if (!note) return;
  if (!note.parentId) await keepFolder(note.folder);
  await storage.updateNote(id, { parentId: null, folder });
  notifyNotesChanged();
}

/** Untermenü „In Ordner verschieben“ (Kontextmenü, Ablage, Handy-Menü) – für eine oder mehrere Notizen. */
export function folderMenu(moving: Note[], notes: Note[], folders: string[]): CtxEntry[] {
  // Eine Unterseite liegt nur über ihre oberste Notiz im Ordner – auch „derselbe“ Ordner ist für sie ein Ziel.
  const isHere = (n: Note, f: string | null) => !n.parentId && folderOf(n, notes) === f;
  const entry = (label: string, f: string | null): CtxEntry => ({
    label,
    checked: moving.every((n) => isHere(n, f)),
    action: () =>
      void (async () => {
        for (const n of moving) if (!isHere(n, f)) await moveNoteToFolder(n.id, f);
      })(),
  });
  return [
    entry('Unsortiert', null),
    ...folders.map((f) => entry(folderLabel(f), f)),
    CTX_SEP,
    { label: 'Neuer Ordner …', action: () => openFolderDialog({ parent: null, moveNotes: moving.map((n) => n.id) }) },
  ];
}
