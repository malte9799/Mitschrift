import { idbAdapter } from './idbAdapter';
import { captureBeforeUpdate, KEEP_VERSIONS } from './history';
export { KEEP_VERSIONS };
import type { Note, NotePatch, StorageAdapter } from './types';

export type {
  CalendarEvent,
  CalendarEventPatch,
  CalendarSource,
  ConflictChoice,
  MergeResult,
  NoteConflict,
  CardReview,
  FolderDef,
  PropertyDef,
  PropValue,
  Note,
  NoteVersion,
  NotePatch,
  Snippet,
  StorageAdapter,
  StorageDump,
  Tag,
  TagColor,
  TagPatch,
  Term,
  TermPatch,
  TrashedNote,
} from './types';

let active: StorageAdapter = idbAdapter;

/** Wird beim Start gesetzt (siehe `vault/`): Browser-Speicher oder ein gewählter Ordner. */
export function setActiveStorage(adapter: StorageAdapter) {
  active = adapter;
}

/** Der aktive Speicher ohne Sync-Hooks – für den Sync selbst, der Änderungen anderer Geräte direkt einspielt (kein Echo). */
export function getActiveAdapter(): StorageAdapter {
  return active;
}

/** Einhängepunkte für den Sync (src/sync): lokale Änderungen an Notizen werden gemeldet, nie blockiert. */
export interface SyncHooks {
  afterCreate(note: Note): void;
  afterUpdate(note: Note, patch: NotePatch): void;
  afterDelete(id: string): void;
  afterRestore(note: Note): void;
  /** Die Liste der Ordner (Name, Symbol, Farbe …) wurde in der App geändert. */
  afterFolders?(): void;
  /** Die Tag-Liste (Name, Farbe) wurde in der App geändert; `merged`: [aufgegangenes Tag, Ziel]. */
  afterTags?(merged?: [string, string]): void;
}
let syncHooks: SyncHooks | null = null;
export function setSyncHooks(hooks: SyncHooks | null) {
  syncHooks = hooks;
}
/** Weitere Beobachter lokaler Änderungen (z. B. das Teilen in Vaults ohne Sync), neben den Sync-Hooks. */
const extraHooks = new Set<SyncHooks>();
export function addNoteListener(hooks: SyncHooks): () => void {
  extraHooks.add(hooks);
  return () => extraHooks.delete(hooks);
}
const notify = (fn: (h: SyncHooks) => void) => {
  if (syncHooks) safely(() => fn(syncHooks!));
  for (const h of extraHooks) safely(() => fn(h));
};
/** Fehler des Sync dürfen lokales Speichern nie stören. */
const safely = (fn: () => void) => {
  try {
    fn();
  } catch (err) {
    console.error('Mitschrift Sync:', err);
  }
};

/** Wo der aktive Speicher nicht einfach durchgereicht wird: Verlauf sichern bzw. aufräumen. */
const wrapped: Partial<StorageAdapter> = {
  async createNote(init) {
    const note = await active.createNote(init);
    notify((h) => h.afterCreate(note));
    return note;
  },
  async updateNote(id: string, patch: NotePatch) {
    await captureBeforeUpdate(active, id, patch);
    const note = await active.updateNote(id, patch);
    if (note) notify((h) => h.afterUpdate(note, patch));
    return note;
  },
  async deleteNote(id: string) {
    const children = (await active.listNotes()).filter((n) => n.parentId === id);
    await active.deleteNote(id);
    notify((h) => h.afterDelete(id));
    // Die Unterseiten sind eine Ebene nach oben gerückt (siehe `liftedPlace`) – auch das müssen die anderen Geräte erfahren.
    for (const { id: childId } of children) {
      const child = await active.getNote(childId);
      if (child) notify((h) => h.afterUpdate(child, { parentId: child.parentId ?? null, folder: child.folder }));
    }
  },
  async restoreNote(id: string) {
    const note = await active.restoreNote(id);
    if (note) notify((h) => h.afterRestore(note));
    return note;
  },
  async saveFolders(list) {
    await active.saveFolders(list);
    notify((h) => h.afterFolders?.());
  },
  async createTag(name, color) {
    const tag = await active.createTag(name, color);
    notify((h) => h.afterTags?.());
    return tag;
  },
  async updateTag(id, patch) {
    const tag = await active.updateTag(id, patch);
    notify((h) => h.afterTags?.());
    return tag;
  },
  async deleteTag(id) {
    await active.deleteTag(id);
    notify((h) => h.afterTags?.());
  },
  async mergeTag(sourceId, targetId) {
    await active.mergeTag(sourceId, targetId);
    if (sourceId !== targetId) notify((h) => h.afterTags?.([sourceId, targetId]));
  },
  async purgeNote(id: string) {
    await active.purgeNote(id);
    await active.deleteVersions(id).catch(() => undefined);
  },
};

/** Aktiver Speicher – leitet jeden Aufruf an den gerade gewählten Adapter weiter. */
export const storage: StorageAdapter = new Proxy({} as StorageAdapter, {
  get: (_target, key) => wrapped[key as keyof StorageAdapter] ?? active[key as keyof StorageAdapter],
});

/** Sichert den aktuellen Stand sofort (ohne Wartezeit) – vor dem Wiederherstellen eines älteren Stands. */
export function snapshotNow(id: string, nextContent: string) {
  return captureBeforeUpdate(active, id, { content: nextContent }, true);
}
