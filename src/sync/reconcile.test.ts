import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { createIdbAdapter } from '@/storage/idbAdapter';
import type { Note, StorageAdapter } from '@/storage/types';
import { createHooks } from './bridge';
import type { Applier, NoteMeta, SyncEngine } from './engine';
import { reconcileAll, reconcileIds, suspiciousVanish, type ReconcileDeps } from './reconcile';

(globalThis as { window?: unknown }).window ??= new EventTarget();

const doc = (t: string) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
const meta = (over: Partial<NoteMeta> = {}): NoteMeta => ({
  title: 'T', parentId: null, folder: null, tags: [], starred: false, template: false, props: {}, createdAt: 1, updatedAt: 100, deleted: false, ...over,
});

/** Engine im Arbeitsspeicher: genug für den Abgleich (Index, Inhalt aus dem Bereich). */
function fakeEngine(metas: Record<string, NoteMeta>, contents: Record<string, string> = {}) {
  const calls = { setMeta: [] as [string, Partial<NoteMeta>][], pulled: [] as string[], replaced: [] as string[], seeded: [] as string[] };
  const e = {
    ready: Promise.resolve(),
    hasNote: (id: string) => id in metas,
    getMeta: (id: string) => (metas[id] ? { ...metas[id] } : null),
    noteIds: () => Object.keys(metas),
    setMeta(id: string, f: Partial<NoteMeta>) {
      calls.setMeta.push([id, f]);
      metas[id] = { ...(metas[id] ?? meta()), ...f };
    },
    addMissingSideNotes: async () => undefined,
    readContent: async (id: string) => contents[id] ?? '',
    replaceContent: async (id: string) => void calls.replaced.push(id),
    pullContent: async (id: string) => void calls.pulled.push(id),
    seedNotes: async (notes: Note[]) => {
      for (const n of notes) {
        calls.seeded.push(n.id);
        metas[n.id] ??= meta({ title: n.title, updatedAt: n.updatedAt });
      }
    },
  } as unknown as SyncEngine;
  return { e, calls, metas };
}

function setup(metas: Record<string, NoteMeta>, adapter: StorageAdapter, extra: Partial<ReconcileDeps> = {}, contents: Record<string, string> = {}) {
  const { e, calls } = fakeEngine(metas, contents);
  const changed: string[] = [];
  const applier: Applier = { metaChanged: async (ids) => void changed.push(...ids), contentChanged: async () => undefined };
  const deps: ReconcileDeps = { engine: e, adapter: () => adapter, applier, recheckMs: 5, ...extra };
  return { deps, calls, changed, metas };
}

let n = 0;
const freshAdapter = () => createIdbAdapter(`reconcile-test-${n++}`);

describe('Löschen bekommt eine neue Zeit (Hooks)', () => {
  it('afterDelete und afterRestore setzen updatedAt neu', async () => {
    const { e, calls } = fakeEngine({ a: meta({ updatedAt: 50 }) });
    const hooks = createHooks(() => e);
    const t0 = Date.now();
    hooks.afterDelete('a');
    await vi.waitFor(() => expect(calls.setMeta.length).toBe(1));
    expect(calls.setMeta[0][1]).toMatchObject({ deleted: true });
    expect(calls.setMeta[0][1].updatedAt).toBeGreaterThanOrEqual(t0);
    hooks.afterRestore({ id: 'a', parentId: null, updatedAt: 10 } as Note);
    await vi.waitFor(() => expect(calls.setMeta.length).toBe(2));
    expect(calls.setMeta[1][1]).toMatchObject({ deleted: false });
    expect(calls.setMeta[1][1].updatedAt).toBeGreaterThanOrEqual(t0);
  });

  it('gelöscht (neue Zeit) gewinnt gegen eine ältere Bearbeitung: die Notiz bleibt gelöscht', async () => {
    const adapter = freshAdapter();
    const note = await adapter.createNote({ title: 'Alt', content: doc('x') });
    // Löschen kam nach der Bearbeitung der lokalen Datei.
    const { deps, calls, changed } = setup({ [note.id]: meta({ deleted: true, updatedAt: note.updatedAt + 1000 }) }, adapter);
    await reconcileAll(deps);
    expect(calls.setMeta).toEqual([]); // nicht wiederbelebt
    expect(changed).toEqual([note.id]); // Löschung wird hier nachgezogen
  });

  it('echt neuere Bearbeitung nach dem Löschen belebt die Notiz', async () => {
    const adapter = freshAdapter();
    const note = await adapter.createNote({ title: 'Neu', content: doc('x') });
    const { deps, calls } = setup({ [note.id]: meta({ deleted: true, updatedAt: note.updatedAt - 1000 }) }, adapter);
    await reconcileAll(deps);
    expect(calls.setMeta[0][1]).toMatchObject({ deleted: false });
  });
});

describe('Änderung von außen verliert gegen neuere Fassung: Konfliktkopie', () => {
  it('abweichender Inhalt: die Datei bleibt als „Titel (Konflikt …)“ erhalten, der Bereich gewinnt', async () => {
    const adapter = freshAdapter();
    const note = await adapter.createNote({ title: 'Mathe', content: doc('von außen') });
    const { deps, calls, changed } = setup({ [note.id]: meta({ title: 'Mathe', updatedAt: note.updatedAt + 5000 }) }, adapter, {}, { [note.id]: doc('aus der Cloud') });
    await reconcileIds(deps, [note.id]);
    const all = await adapter.listNotes();
    const copy = all.find((x) => x.id !== note.id);
    expect(copy?.title).toMatch(/^Mathe \(Konflikt .+\)$/);
    expect(copy?.content).toBe(doc('von außen'));
    expect(changed).toEqual([note.id]); // Bereich gewinnt
    expect(calls.pulled).toEqual([note.id]);
    expect(calls.seeded).toEqual([copy!.id]); // die Kopie geht selbst in den Sync
    // Dieselbe Fassung noch einmal gemeldet: keine zweite Kopie.
    await reconcileIds(deps, [note.id]);
    expect((await adapter.listNotes()).length).toBe(2);
  });

  it('gleicher Inhalt (nur andere Schreibweise): keine Kopie', async () => {
    const adapter = freshAdapter();
    const note = await adapter.createNote({ title: 'Gleich', content: doc('x') });
    const { deps } = setup({ [note.id]: meta({ updatedAt: note.updatedAt + 5000 }) }, adapter, {}, { [note.id]: JSON.stringify(JSON.parse(doc('x')), null, 2) });
    await reconcileIds(deps, [note.id]);
    expect((await adapter.listNotes()).length).toBe(1);
  });
});

describe('Verschwundene Notizen: Nachprüfung und Massenlöschung', () => {
  it('Notiz kommt innerhalb der Wartezeit zurück: bleibt am Leben; bleibt sie weg: gelöscht mit neuer Zeit', async () => {
    const adapter = freshAdapter();
    const back = await adapter.createNote({ title: 'Zurück', content: doc('x') });
    const { deps, metas } = setup({ [back.id]: meta({ updatedAt: back.updatedAt }), gone: meta({ updatedAt: 1 }) }, adapter);
    const real = adapter.getNote.bind(adapter);
    let hide = true;
    adapter.getNote = async (id) => (id === 'gone' || (hide && id === back.id) ? undefined : real(id));
    setTimeout(() => (hide = false), 1);
    const t0 = Date.now();
    await reconcileIds(deps, [back.id, 'gone']);
    expect(metas[back.id].deleted).toBe(false);
    expect(metas.gone.deleted).toBe(true);
    expect(metas.gone.updatedAt).toBeGreaterThanOrEqual(t0);
  });

  it('Grenze: mehr als 20 Notizen oder (ab 3) mehr als 20 %', () => {
    expect(suspiciousVanish(1, 2)).toBe(false);
    expect(suspiciousVanish(2, 5)).toBe(false);
    expect(suspiciousVanish(3, 10)).toBe(true);
    expect(suspiciousVanish(21, 1000)).toBe(true);
    expect(suspiciousVanish(20, 1000)).toBe(false);
  });

  function manyKnown(count: number, total: number) {
    const ids = Array.from({ length: total }, (_, i) => `n${i}`);
    const metas = Object.fromEntries(ids.map((id) => [id, meta({ updatedAt: 10 })]));
    const known = { load: async () => ({ at: 1000, ids }), save: vi.fn(async () => undefined) };
    return { ids, metas, known, vanished: ids.slice(0, count) };
  }

  it('Massenlöschung beim Start ohne Rückfrage-Funktion: nichts wird gelöscht, die Notizen werden wiederhergestellt', async () => {
    const k = manyKnown(10, 10); // Ordner leer: verschoben oder nicht eingehängt
    const { deps, changed } = setup(k.metas, freshAdapter(), { known: k.known });
    await reconcileAll(deps);
    expect(Object.values(k.metas).filter((m) => m.deleted)).toHaveLength(0);
    expect(changed.sort()).toEqual([...k.ids].sort());
  });

  it('Massenlöschung mit „Löschen übernehmen“ in der Rückfrage: markiert alle; unter der Grenze ohne Rückfrage', async () => {
    const adapter = freshAdapter();
    const k = manyKnown(4, 10);
    const metas = { ...k.metas };
    const confirmVanished = vi.fn(async () => 'delete' as const);
    const { deps } = setup(metas, adapter, { known: k.known, confirmVanished });
    await reconcileAll(deps);
    await vi.waitFor(() => expect(Object.values(metas).filter((m) => m.deleted).length).toBe(10)); // lokal ist alles weg
    expect(confirmVanished).toHaveBeenCalledWith({ count: 10, total: 10 });

    const k2 = manyKnown(1, 20);
    const adapter2 = freshAdapter();
    const local = await Promise.all(k2.ids.slice(1).map(async (id) => adapter2.createNote({ title: id }).then((x) => x.id)));
    const metas2: Record<string, NoteMeta> = { [k2.ids[0]]: meta({ updatedAt: 10 }) };
    for (const id of local) metas2[id] = meta({ updatedAt: 10 });
    const ask = vi.fn(async () => 'restore' as const);
    const known2 = { load: async () => ({ at: 1000, ids: [k2.ids[0], ...local] }), save: vi.fn(async () => undefined) };
    const { deps: deps2 } = setup(metas2, adapter2, { known: known2, confirmVanished: ask });
    await reconcileAll(deps2);
    expect(ask).not.toHaveBeenCalled(); // 1 von 20: unter der Grenze
    expect(metas2[k2.ids[0]].deleted).toBe(true);
  });

  it('anderswo nach dem letzten Stand bearbeitet: nicht löschen', async () => {
    const adapter = freshAdapter();
    const metas = { x: meta({ updatedAt: 5000 }) };
    const known = { load: async () => ({ at: 1000, ids: ['x'] }), save: vi.fn(async () => undefined) };
    const { deps, changed } = setup(metas, adapter, { known });
    await reconcileAll(deps);
    expect(metas.x.deleted).toBe(false);
    expect(changed).toEqual(['x']);
  });
});
