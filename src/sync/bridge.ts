import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type * as Y from 'yjs';
import { emitExternalChange } from '@/storage/changes';
import { getActiveAdapter, type NotePatch, type SyncHooks } from '@/storage';
import type { Note, StorageAdapter } from '@/storage/types';
import { FIELD, type Applier, type NoteMeta, type SyncEngine } from './engine';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function emit(ids: string[]) {
  // `source: 'sync'`: Der Sync reicht Änderungen, die er selbst eingespielt hat, nicht noch einmal weiter.
  if (ids.length) emitExternalChange({ notes: ids, tags: false, snippets: false, terms: false, events: false, source: 'sync' });
}

/** Übernimmt Änderungen eines anderen Geräts mit dessen Zeitstempel (jeder Speicher kann das; Rückfall: normales Aktualisieren). */
function putSynced(a: StorageAdapter, id: string, patch: Partial<Note>) {
  return a.putSynced ? a.putSynced(id, patch) : a.updateNote(id, patch);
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

/**
 * Schreibt Änderungen anderer Geräte in den gerade offenen Speicher (App-Speicher oder Ordner) – direkt, ohne die Sync-Hooks, kein Echo.
 * `adapter` ist nur für Tests austauschbar. `holdBack`: IDs, die nicht neu angelegt werden, solange sie dort stehen.
 */
export function createApplier(engine: () => SyncEngine, adapter: () => StorageAdapter = getActiveAdapter, holdBack?: ReadonlySet<string>): Applier {
  return {
    async metaChanged(ids, opts) {
      const e = engine();
      const changed: string[] = [];
      for (const id of ids) {
        const meta = e.getMeta(id);
        if (!meta) continue;
        let local = await adapter().getNote(id);
        // Frischer Sync-Zustand und lokal neuer als der Bereich (z. B. Ordner von einem anderen Gerät kopiert): lokale Arbeit nicht überschreiben.
        if (opts?.initial && local && local.updatedAt > (meta.updatedAt ?? 0)) continue;
        if (meta.deleted) {
          if (local) {
            await adapter().deleteNote(id);
            changed.push(id);
          }
          continue;
        }
        // Bei geschlossener App gelöscht? Erst der Abgleich (`reconcileAll`) entscheidet, ob die Notiz zurückkommt.
        if (!local && holdBack?.has(id)) continue;
        if (!local) local = await adapter().restoreNote(id);
        if (!local) {
          const content = await e.readContent(id);
          await adapter().createNote({ id, ...fields(meta), content } as NotePatch);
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
          await putSynced(adapter(), id, { ...(patch as Partial<Note>), updatedAt: meta.updatedAt ?? local.updatedAt });
          // Offene Notiz nicht neu aufbauen (Cursor!) – ihr Editor hängt direkt am Y.Doc.
          if (!e.isOpen(id)) changed.push(id);
        }
      }
      emit(changed);
    },

    async contentChanged(id, doc: Y.Doc, opts) {
      const local = await adapter().getNote(id);
      if (!local) return; // kommt mit den Metadaten (siehe oben)
      if (opts?.initial && local.updatedAt > (engine().getMeta(id)?.updatedAt ?? 0)) return; // siehe metaChanged
      const frag = doc.getXmlFragment(FIELD);
      if (!frag.length) return;
      const content = withSideNotes(JSON.stringify(yXmlFragmentToProsemirrorJSON(frag)), local.content);
      if (content === local.content) return;
      // Bearbeitungszeit aus dem Index (vom Gerät, das geändert hat). Das eigene Echo nach dem Hochladen
      // ändert so nur die Schreibweise des JSON, nicht die Zeit.
      await putSynced(adapter(), id, { content, updatedAt: engine().getMeta(id)?.updatedAt ?? local.updatedAt });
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
    // Löschen und Wiederherstellen sind Bearbeitungen und bekommen eine neue Zeit – sonst setzt eine ältere Bearbeitung von einem anderen
    // Gerät die Notiz wieder ins Leben (Der Abgleich entscheidet nach `updatedAt`).
    afterDelete: (id) => run((e) => void (e.hasNote(id) && e.setMeta(id, { deleted: true, updatedAt: Date.now() }))),
    afterRestore: (note: Note) =>
      run((e) => void (e.hasNote(note.id) ? e.setMeta(note.id, { deleted: false, parentId: note.parentId ?? null, updatedAt: Math.max(Date.now(), note.updatedAt) }) : e.seedNotes([note], false))),
  };
}
