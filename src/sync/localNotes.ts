/**
 * Notizen eines Vaults ohne Sync als Y.Docs, damit sie geteilt werden können. Der Vault bleibt die Wahrheit:
 *  - Der Stand der Y.Docs liegt zusätzlich in einer kleinen IndexedDB (`SyncDb`), damit er nach einem Neustart zur Geschichte im
 *    Freigabe-Raum passt (ein neu aus dem Text gebautes Dokument würde den Inhalt beim Abgleich verdoppeln).
 *  - Speichern im Vault (Editor, Import, anderer Editor im Ordner) fließt als Unterschied in das Y.Doc (`alignContent`/Hook).
 *  - Änderungen, die über die Freigabe kommen, schreibt diese Quelle zurück in den Vault.
 */
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type { Schema } from '@tiptap/pm/model';
import { emitExternalChange, onExternalChange } from '@/storage/changes';
import { addNoteListener } from '@/storage';
import type { Note, StorageAdapter } from '@/storage/types';
import type { SyncDb } from './db';
import { FIELD, contentToDocJson, type OpenNote } from './engine';
import type { NoteSource, SourceMeta } from './noteSource';

const FROM_STORE = Symbol('local-from-store');
const PERSIST_MS = 400;

interface Entry {
  doc: Y.Doc;
  awareness?: Awareness;
  /** Offen für die Vermittlung oder den Editor. */
  refs: number;
  /** Davon: der Editor hängt direkt am Dokument. */
  editorRefs: number;
  timer?: ReturnType<typeof setTimeout>;
  dirty: boolean;
}

export interface LocalNotesOptions {
  adapter: () => StorageAdapter;
  db: Pick<SyncDb, 'getDoc' | 'putDoc'>;
  schema: () => Promise<Schema>;
  /** Zum Testen austauschbar (Standard: Hooks des Speichers und Änderungen von außen). */
  listen?: (cb: { changed(id: string): void }) => () => void;
}

export class LocalNotes implements NoteSource {
  private metas = new Map<string, SourceMeta>();
  private entries = new Map<string, Entry>();
  private listeners = new Set<() => void>();
  private off: (() => void)[] = [];
  readonly ready: Promise<void>;

  constructor(private o: LocalNotesOptions) {
    this.ready = this.load();
    const changed = (id: string) => void this.refresh(id);
    if (o.listen) this.off.push(o.listen({ changed }));
    else {
      this.off.push(
        addNoteListener({
          afterCreate: (n) => this.setMeta(n),
          afterUpdate: (n, patch) => {
            this.setMeta(n);
            if (patch.content !== undefined) void this.mirror(n);
          },
          afterDelete: (id) => this.drop(id),
          afterRestore: (n) => this.setMeta(n),
        }),
        onExternalChange((c) => {
          // Von uns selbst zurückgeschrieben (`source: 'sync'`) muss nicht erneut gelesen werden.
          if (c.source === 'sync') return;
          for (const id of c.notes) changed(id);
        }),
      );
    }
  }

  private async load() {
    for (const n of await this.o.adapter().listNotes()) this.metas.set(n.id, { title: n.title, parentId: n.parentId ?? null });
  }

  private notify() {
    for (const l of this.listeners) l();
  }

  private setMeta(n: Note) {
    const m = { title: n.title, parentId: n.parentId ?? null };
    const prev = this.metas.get(n.id);
    this.metas.set(n.id, m);
    if (!prev || prev.title !== m.title || prev.parentId !== m.parentId) this.notify();
  }

  private drop(id: string) {
    if (this.metas.delete(id)) this.notify();
  }

  /** Eine Notiz neu aus dem Speicher lesen (Änderung von außen). */
  private async refresh(id: string) {
    const n = await this.o.adapter().getNote(id);
    if (!n) return this.drop(id);
    this.setMeta(n);
    await this.mirror(n);
  }

  /** Inhalt aus dem Vault in ein geöffnetes Dokument übernehmen (nur wenn der Editor nicht direkt daran hängt). */
  private async mirror(n: Note) {
    const e = this.entries.get(n.id);
    if (!e || e.editorRefs > 0) return;
    await this.apply(n.id, e, n.content);
  }

  private async apply(id: string, e: Entry, content: string) {
    const json = contentToDocJson(content);
    if (!json) return;
    try {
      const schema = await this.o.schema();
      e.doc.transact(() => prosemirrorJSONToYXmlFragment(schema, json, e.doc.getXmlFragment(FIELD)), FROM_STORE);
    } catch (err) {
      console.warn(`[Teilen] Inhalt der Notiz ${id} ließ sich nicht übernehmen`, err);
    }
  }

  hasNote = (id: string) => this.metas.has(id);
  getMeta = (id: string) => this.metas.get(id) ?? null;
  noteIds = () => [...this.metas.keys()];
  subscribe(cb: () => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async alignContent(id: string) {
    await this.ready;
    const e = this.entries.get(id);
    const n = await this.o.adapter().getNote(id);
    if (e && n) await this.apply(id, e, n.content);
  }

  private async load1(id: string): Promise<Entry> {
    const have = this.entries.get(id);
    if (have) return have;
    const doc = new Y.Doc();
    const state = await this.o.db.getDoc(`n:${id}`);
    const again = this.entries.get(id);
    if (again) return again;
    if (state) Y.applyUpdate(doc, state, FROM_STORE);
    const e: Entry = { doc, refs: 0, editorRefs: 0, dirty: false };
    doc.on('update', (_u: Uint8Array, origin: unknown) => {
      e.dirty = true;
      clearTimeout(e.timer);
      e.timer = setTimeout(() => void this.flush(id, e, origin !== FROM_STORE), PERSIST_MS);
    });
    this.entries.set(id, e);
    return e;
  }

  /** Stand sichern und – bei Änderungen, die nicht aus dem Vault stammen – in den Vault schreiben. */
  private async flush(id: string, e: Entry, intoStore: boolean) {
    if (!e.dirty) return;
    e.dirty = false;
    await this.o.db.putDoc(`n:${id}`, Y.encodeStateAsUpdate(e.doc));
    if (!intoStore) return;
    const frag = e.doc.getXmlFragment(FIELD);
    if (!frag.length) return;
    const a = this.o.adapter();
    const prev = await a.getNote(id);
    if (!prev) return;
    // Randnotizen liegen neben dem Text, nicht im Y.Doc: vorhandene behalten.
    let json = yXmlFragmentToProsemirrorJSON(frag) as Record<string, unknown>;
    try {
      const side = (JSON.parse(prev.content) as { sideNotes?: unknown[] }).sideNotes;
      if (side?.length) json = { ...json, sideNotes: side };
    } catch {
      /* alter Inhalt war kein JSON */
    }
    const content = JSON.stringify(json);
    if (content === prev.content) return;
    await (a.putSynced ? a.putSynced(id, { content, updatedAt: Date.now() }) : a.updateNote(id, { content }));
    // Ein Editor, der am Dokument hängt, sieht die Änderung ohnehin; sonst die Ansichten neu lesen lassen.
    if (e.editorRefs === 0) emitExternalChange({ notes: [id], tags: false, snippets: false, terms: false, events: false, source: 'sync' });
  }

  async openNote(id: string, opts: { editor?: boolean } = {}): Promise<OpenNote> {
    await this.ready;
    const e = await this.load1(id);
    e.refs++;
    if (opts.editor) e.editorRefs++;
    const fresh = !e.dirty && e.doc.getXmlFragment(FIELD).length === 0;
    // Ohne gesicherten Stand: Inhalt aus dem Vault (bei geteilten Notizen holt `alignContent` den Raum-Stand erst, dann den Inhalt).
    if (fresh && opts.editor) await this.alignContent(id);
    e.awareness ??= new Awareness(e.doc);
    let released = false;
    return {
      doc: e.doc,
      awareness: e.awareness,
      release: () => {
        if (released) return;
        released = true;
        e.refs--;
        if (opts.editor) e.editorRefs--;
        if (e.refs === 0) void this.dropIfUnused(id, e);
      },
    };
  }

  private async dropIfUnused(id: string, e: Entry) {
    clearTimeout(e.timer);
    await this.flush(id, e, true).catch(() => undefined);
    if (e.refs === 0 && this.entries.get(id) === e) {
      e.awareness?.destroy();
      e.doc.destroy();
      this.entries.delete(id);
    }
  }

  stop() {
    this.off.forEach((f) => f());
    this.off = [];
    for (const [id, e] of [...this.entries]) {
      clearTimeout(e.timer);
      void this.flush(id, e, true).catch(() => undefined);
    }
  }
}
