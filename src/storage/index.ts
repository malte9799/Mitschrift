import { idbAdapter } from './idbAdapter';
import { captureBeforeUpdate, KEEP_VERSIONS } from './history';
export { KEEP_VERSIONS };
import type { NotePatch, StorageAdapter } from './types';

export type {
  CalendarEvent,
  CalendarEventPatch,
  CalendarSource,
  ConflictChoice,
  MergeResult,
  NoteConflict,
  CardReview,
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

/** Wo der aktive Speicher nicht einfach durchgereicht wird: Verlauf sichern bzw. aufräumen. */
const wrapped: Partial<StorageAdapter> = {
  async updateNote(id: string, patch: NotePatch) {
    await captureBeforeUpdate(active, id, patch);
    return active.updateNote(id, patch);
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
