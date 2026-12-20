import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { idbAdapter } from '@/storage/idbAdapter';
import { createApplier as realApplier } from './bridge';
import { noteContent } from './sideNotes';
import type { NoteMeta, SyncEngine } from './engine';

// emitExternalChange meldet über window-Events; in Node reicht ein EventTarget.
(globalThis as { window?: unknown }).window ??= new EventTarget();

const createApplier = (e: () => SyncEngine) => realApplier(e, () => idbAdapter);

const OLD = Date.UTC(2025, 0, 1);

function fakeEngine(metas: Record<string, NoteMeta>) {
  return {
    index: new Y.Doc(),
    getMeta: (id: string) => metas[id] ?? null,
    isOpen: () => false,
    readContent: async () => '',
    contentOf: async (doc: Y.Doc, previous: string) => noteContent(doc, null as never, previous), // ohne Randnotizen braucht es kein Schema
  } as unknown as SyncEngine;
}

const meta = (over: Partial<NoteMeta>): NoteMeta => ({
  title: 'T', parentId: null, folder: null, tags: [], starred: false, template: false, props: {},
  createdAt: OLD, updatedAt: OLD, deleted: false, ...over,
});

describe('Sync-Bridge', () => {
  it('Inhalt vom Server ändert die Bearbeitungszeit nicht auf „jetzt“', async () => {
    const note = await idbAdapter.createNote({ title: 'T', content: '{"type":"doc","content":[]}' });
    const e = fakeEngine({ [note.id]: meta({ updatedAt: OLD }) });
    const doc = new Y.Doc();
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('Hallo')]);
    doc.getXmlFragment('default').insert(0, [p]);
    await createApplier(() => e).contentChanged(note.id, doc);
    const after = await idbAdapter.getNote(note.id);
    expect(after?.content).toContain('Hallo');
    expect(after?.updatedAt).toBe(OLD);
  });

  it('Metadaten vom Server übernehmen den Zeitstempel des anderen Geräts', async () => {
    const note = await idbAdapter.createNote({ title: 'Alt' });
    const e = fakeEngine({ [note.id]: meta({ title: 'Neu', updatedAt: OLD + 5000 }) });
    await createApplier(() => e).metaChanged([note.id]);
    const after = await idbAdapter.getNote(note.id);
    expect(after?.title).toBe('Neu');
    expect(after?.updatedAt).toBe(OLD + 5000);
  });
});
