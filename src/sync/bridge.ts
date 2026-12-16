import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type * as Y from 'yjs';
import { idbAdapter, putSyncedNote } from '@/storage/idbAdapter';
import { emitExternalChange } from '@/storage/changes';
import type { NotePatch, SyncHooks } from '@/storage';
import type { Note } from '@/storage/types';
import { FIELD, type Applier, type NoteMeta, type SyncEngine } from './engine';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function emit(ids: string[]) {
  if (ids.length) emitExternalChange({ notes: ids, tags: false, snippets: false, terms: false, events: false });
}

/** `sideNotes` (Randnotizen) liegen im Tiptap-JSON neben dem Text, aber nicht im Y.Doc – lokal vorhandene behalten. */
function withSideNotes(json: string, previous: string): string {
  if (!previous) return json;
  try {
    const sideNotes = JSON.parse(previous).sideNotes;
    if (sideNotes?.length) return JSON.stringify({ ...JSON.parse(json), sideNotes });
  } catch {
    /* alter Inhalt war kein JSON */
  }
  return json;
}

function fields(meta: NoteMeta) {
  const { deleted: _d, ...rest } = meta;
  return rest;
}

/** Schreibt Änderungen anderer Geräte in den Browser-Speicher (direkt, ohne die Sync-Hooks – kein Echo). */
export function createApplier(engine: () => SyncEngine): Applier {
  return {
    async metaChanged(ids) {
      const e = engine();
      const changed: string[] = [];
      for (const id of ids) {
        const meta = e.getMeta(id);
        if (!meta) continue;
        let local = await idbAdapter.getNote(id);
        if (meta.deleted) {
          if (local) {
            await idbAdapter.deleteNote(id);
            changed.push(id);
          }
          continue;
        }
        if (!local) local = await idbAdapter.restoreNote(id);
        if (!local) {
          const content = await e.readContent(id);
          await idbAdapter.createNote({ id, ...fields(meta), content } as NotePatch);
          changed.push(id);
          continue;
        }
        const patch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(fields(meta))) {
          if (k === 'createdAt') continue;
          if (!same((local as unknown as Record<string, unknown>)[k] ?? null, v)) patch[k] = v;
        }
        if (Object.keys(patch).length) {
          // Zeitstempel des anderen Geräts übernehmen, nicht „jetzt“.
          await putSyncedNote(id, { ...(patch as Partial<Note>), updatedAt: meta.updatedAt ?? local.updatedAt });
          // Offene Notiz nicht neu aufbauen (Cursor!) – ihr Editor hängt direkt am Y.Doc.
          if (!e.isOpen(id)) changed.push(id);
        }
      }
      emit(changed);
    },

    async contentChanged(id, doc: Y.Doc) {
      const local = await idbAdapter.getNote(id);
      if (!local) return; // kommt mit den Metadaten (siehe oben)
      const frag = doc.getXmlFragment(FIELD);
      if (!frag.length) return;
      const content = withSideNotes(JSON.stringify(yXmlFragmentToProsemirrorJSON(frag)), local.content);
      if (content === local.content) return;
      // Bearbeitungszeit aus dem Index (vom Gerät, das geändert hat). Das eigene Echo nach dem Hochladen
      // ändert so nur die Schreibweise des JSON, nicht die Zeit.
      await putSyncedNote(id, { content, updatedAt: engine().getMeta(id)?.updatedAt ?? local.updatedAt });
      emit([id]);
    },
  };
}

/** Meldet lokale Änderungen aus `storage` an den Sync. */
export function createHooks(engine: () => SyncEngine): SyncHooks {
  const run = (fn: (e: SyncEngine) => Promise<void> | void) => {
    const e = engine();
    void e.ready.then(() => fn(e)).catch((err) => console.error('Mitschrift Sync:', err));
  };
  return {
    afterCreate: (note) => run((e) => e.seedNotes([note], false)),
    afterUpdate: (note, patch) =>
      run(async (e) => {
        if (!e.hasNote(note.id)) return e.seedNotes([note], false);
        const f: Partial<NoteMeta> = { updatedAt: note.updatedAt };
        if ('title' in patch) f.title = note.title;
        if ('parentId' in patch) f.parentId = note.parentId ?? null;
        if ('folder' in patch) f.folder = note.folder;
        if ('tags' in patch) f.tags = note.tags;
        if ('starred' in patch) f.starred = note.starred;
        if ('template' in patch) f.template = !!note.template;
        if ('props' in patch) f.props = note.props ?? {};
        e.setMeta(note.id, f);
        // Inhalt kommt aus dem Editor (hängt am Y.Doc). Nur wenn das Dokument noch leer ist (Import …) übernehmen.
        if (patch.content !== undefined) await e.fillIfEmpty(note.id, patch.content);
      }),
    afterDelete: (id) => run((e) => void (e.hasNote(id) && e.setMeta(id, { deleted: true }))),
    afterRestore: (note: Note) => run((e) => void (e.hasNote(note.id) ? e.setMeta(note.id, { deleted: false, parentId: note.parentId ?? null }) : e.seedNotes([note], false))),
  };
}
