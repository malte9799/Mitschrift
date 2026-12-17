import { onExternalChange } from '@/storage/changes';
import type { Note, StorageAdapter } from '@/storage/types';
import { metaOf, type Applier, type NoteMeta, type SyncEngine } from './engine';

/**
 * Gleicht den lokalen Speicher mit dem Bereich ab – für alles, was am Sync-Hook (`createHooks`) vorbeikommt:
 * Ordner-Vaults ändern sich auch von außen (Datei in einem anderen Editor bearbeitet, Sync-Dienst wie iCloud bringt Dateien, Notiz
 * von Hand angelegt oder gelöscht). Die Entscheidung folgt der Bearbeitungszeit (`updatedAt`): Die jüngere Fassung gewinnt.
 *
 * Nur bei Änderungen von außen (`deep`) wird auch bei gleicher Zeit der Inhalt verglichen – so fallen Dateien auf, die von Hand
 * bearbeitet wurden, ohne die Zeit anzufassen. Beim Start wird das aus Kostengründen nicht für jede Notiz gemacht.
 */
const META_KEYS = ['title', 'parentId', 'folder', 'tags', 'starred', 'template', 'props'] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function metaDiff(note: Note, meta: NoteMeta): Partial<NoteMeta> {
  const want = metaOf(note);
  const out: Record<string, unknown> = {};
  for (const k of META_KEYS) if (!same(want[k], meta[k])) out[k] = want[k];
  return out as Partial<NoteMeta>;
}

export interface ReconcileDeps {
  engine: SyncEngine;
  adapter: () => StorageAdapter;
  applier: Applier;
}

/** Eine lokale Notiz mit dem Bereich vergleichen. Liefert die Notiz, wenn sie neu hochgeladen (geseedet) werden muss. */
async function reconcileNote({ engine: e, applier }: ReconcileDeps, note: Note, deep: boolean): Promise<Note | null> {
  if (!e.hasNote(note.id)) return note;
  const meta = e.getMeta(note.id)!;
  const remoteTime = meta.updatedAt ?? 0;
  const cmp = note.updatedAt - remoteTime;
  if (meta.deleted) {
    if (cmp > 0) {
      // Nach dem Löschen woanders hier weiter bearbeitet: die Notiz lebt wieder.
      e.setMeta(note.id, { ...metaOf(note), createdAt: meta.createdAt ?? note.createdAt });
      await e.replaceContent(note.id, note.content);
    } else await applier.metaChanged([note.id]); // Löschung eines anderen Geräts nachziehen
    return null;
  }
  if (cmp > 0 || (deep && cmp === 0)) {
    const diff = metaDiff(note, meta);
    if (cmp > 0) diff.updatedAt = note.updatedAt;
    if (Object.keys(diff).length) e.setMeta(note.id, diff);
    // Inhalt: Yjs bekommt nur die Unterschiede, gleicher Inhalt ändert nichts.
    if (cmp > 0 || deep) await e.replaceContent(note.id, note.content);
  } else if (cmp < 0) {
    // Der Bereich ist neuer als die lokale Datei (z. B. veraltete Kopie vom Sync-Dienst, oder die App endete vor dem Schreiben).
    await applier.metaChanged([note.id]);
    await e.pullContent(note.id);
  }
  return null;
}

/** Nach dem Verbinden: alle lokalen Notizen abgleichen, neue hochladen. */
export async function reconcileAll(deps: ReconcileDeps): Promise<void> {
  const seed: Note[] = [];
  for (const note of await deps.adapter().listNotes()) {
    const s = await reconcileNote(deps, note, false);
    if (s) seed.push(s);
  }
  if (seed.length) await deps.engine.seedNotes(seed, false);
}

/** Änderungen von außen an bestimmten Notizen (Ordner-Beobachtung): hochladen, ändern oder als gelöscht melden. */
export async function reconcileIds(deps: ReconcileDeps, ids: string[]): Promise<void> {
  const seed: Note[] = [];
  for (const id of ids) {
    const note = await deps.adapter().getNote(id);
    if (!note) {
      // Datei von außen gelöscht: im Bereich als gelöscht markieren (wie „Löschen“ in der App).
      const meta = deps.engine.getMeta(id);
      if (meta && !meta.deleted) deps.engine.setMeta(id, { deleted: true });
      continue;
    }
    const s = await reconcileNote(deps, note, true);
    if (s) seed.push(s);
  }
  if (seed.length) await deps.engine.seedNotes(seed, false);
}

/** Hört auf Änderungen von außen am Speicher. Eigene Änderungen des Sync (`source: 'sync'`) werden nicht zurückgespielt. */
export function watchExternalChanges(deps: ReconcileDeps): () => void {
  let chain: Promise<unknown> = Promise.resolve();
  const off = onExternalChange((change) => {
    if (change.source === 'sync' || !change.notes.length) return;
    const ids = change.notes;
    chain = chain
      .then(() => deps.engine.ready)
      .then(() => reconcileIds(deps, ids))
      .catch((err) => console.error('Mitschrift Sync: Änderung von außen', err));
  });
  return off;
}
