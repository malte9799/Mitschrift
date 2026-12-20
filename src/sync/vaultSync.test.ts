import 'fake-indexeddb/auto';
import '@/test/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Schema } from '@tiptap/pm/model';
import { FakeServer } from '../../server/test/fakeServer';
import { installFolderWatchEnv, type MemoryStorage } from '@/test/env';
import { createIdbAdapter } from '@/storage/idbAdapter';
import { createAppVault, dbNameFor, resetAppVaultCache } from '@/storage/appVaults';
import { openFolderAdapter, SYNC_LINK_PATH, type FolderAdapter } from '@/storage/vault/folderAdapter';
import { memoryFs, newMemoryFolder } from '@/storage/vault/memoryFs';
import type { FolderDef, Note, StorageAdapter, Tag, TagColor, TagPatch } from '@/storage/types';
import { KeyRing, generateSecret } from './crypto';
import { SyncDb } from './db';
import { FIELD } from './engine';
import { mergeFolder } from './folders';
import { disableFor, enableFor, type SwitchDeps } from './switch';
import { HttpStatusError, type ConnectionHandlers, type Transport } from './transport';
import { mergeTagLook } from './tags';
import { readLink, writeLink } from './vaultLink';
import { createVaultSync, type VaultSync, type VaultSyncOptions } from './vaultSync';

// Der Markdown-Spiegel (Editor-Module) ist hier nicht Thema und braucht ein DOM.
vi.mock('@/storage/vault/mirror', () => ({ buildMirror: async () => '' }));

const schema = new Schema({
  nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', toDOM: () => ['p', 0] }, text: {} },
});
const doc = (...lines: string[]) => JSON.stringify({ type: 'doc', content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const textsOf = (json: string) => (json ? (JSON.parse(json).content as { content?: { text: string }[] }[]).map((p) => p.content?.[0]?.text ?? '').join('|') : '');

async function until(cond: () => boolean | Promise<boolean>, ms = 4000) {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error('Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const running: VaultSync[] = [];
let dbSeq = 0;

interface Device {
  vs: VaultSync;
  adapter: StorageAdapter;
}

/** Ein Gerät: geöffneter Vault (`adapter`) mit laufendem Sync gegen den (Fake-)Server. */
async function device(server: FakeServer, ring: KeyRing, adapter: StorageAdapter, transport?: Transport, extra: { trackVanished?: boolean; dbName?: string; confirmVanished?: VaultSyncOptions['confirmVanished'] } = {}): Promise<Device> {
  const vs = createVaultSync({
    keys: ring,
    db: await SyncDb.open(extra.dbName ?? `vs-test-${dbSeq++}`),
    trackVanished: extra.trackVanished,
    confirmVanished: extra.confirmVanished,
    transport: transport ?? server.client().transport,
    adapter: () => adapter,
    schema: () => schema,
    backoff: [10],
    recheckMs: 20,
  });
  running.push(vs);
  await vs.start();
  return { vs, adapter };
}

/** Lokale Änderung in der App (wie `storage.updateNote`): Speicher ändern und dem Sync melden. */
async function appUpdate(d: Device, id: string, patch: Partial<Note>) {
  const note = await d.adapter.updateNote(id, patch);
  d.vs.hooks.afterUpdate(note!, patch);
}

const synced = (d: Device) => d.vs.engine.getStatus().conn === 'online' && d.vs.engine.getStatus().pending === 0 && !d.vs.engine.getStatus().seeding;

let ring: KeyRing;
let server: FakeServer;
beforeEach(async () => {
  (localStorage as MemoryStorage).clear();
  resetAppVaultCache();
  installFolderWatchEnv();
  ring = await KeyRing.fromSecrets({ 1: generateSecret() });
  server = new FakeServer();
});
afterEach(() => {
  while (running.length) running.pop()!.stop();
});

/** Ordner-Vault mit Beobachtung wie im echten Betrieb (die Umgebung meldet Änderungen). */
async function folderVault(fs = memoryFs(newMemoryFolder(), 'Schule')) {
  const adapter: FolderAdapter = await openFolderAdapter(fs);
  const stopWatching = adapter.watch();
  return { fs, adapter, stopWatching };
}

async function findNoteFile(fs: ReturnType<typeof memoryFs>, id: string) {
  for (const [path, f] of fs.folder.files) {
    if (!path.startsWith('.mitschrift/notizen/')) continue;
    const data = JSON.parse(await f.text.text()) as Record<string, unknown>;
    if (data.id === id) return { path, data };
  }
  return null;
}

describe('Sync eines Ordner-Vaults mit einem App-Speicher-Vault auf einem anderen Gerät', () => {
  it('Einschalten in A, aus der Cloud in B öffnen, Änderungen laufen in beide Richtungen', async () => {
    const a = await folderVault();
    const n1 = await a.adapter.createNote({ title: 'Mathe', content: doc('Ableitung') });
    const n2 = await a.adapter.createNote({ title: 'Physik', content: doc('Kraft', 'Masse') });
    const A = await device(server, ring, a.adapter);
    await until(() => synced(A));

    // B: neuer, leerer App-Speicher-Vault mit eigener Datenbank, verknüpft mit demselben Bereich.
    const info = createAppVault('Schule (Cloud)');
    const b = createIdbAdapter(dbNameFor(info.id));
    const B = await device(server, ring, b);
    await until(async () => (await b.listNotes()).length === 2);
    const mathe = await b.getNote(n1.id);
    expect(mathe?.title).toBe('Mathe');
    expect(textsOf(mathe!.content)).toBe('Ableitung');
    expect(textsOf((await b.getNote(n2.id))!.content)).toBe('Kraft|Masse');
    expect(mathe?.updatedAt).toBe(n1.updatedAt); // Zeitstempel des anderen Geräts, nicht „jetzt“

    // B ändert den Titel (Hook) und den Inhalt (Editor am Y.Doc); A bekommt beides in den Ordner.
    await appUpdate(B, n1.id, { title: 'Analysis' });
    const open = await B.vs.engine.openNote(n1.id);
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('Integral')]);
    open.doc.getXmlFragment(FIELD).push([p]);
    open.release();
    await until(async () => (await a.adapter.getNote(n1.id))?.title === 'Analysis' && textsOf((await a.adapter.getNote(n1.id))!.content) === 'Ableitung|Integral');
    const file = await findNoteFile(a.fs, n1.id);
    expect(file?.data.title).toBe('Analysis');
    expect(file?.path).toContain('Analysis'); // Dateiname folgt dem Titel
    a.stopWatching();
  });

  it('Änderungen von außen im Ordner (anderer Editor) fließen in den Sync: ändern, anlegen, umbenennen, löschen', async () => {
    const a = await folderVault();
    const n1 = await a.adapter.createNote({ title: 'Eins', content: doc('alt') });
    const A = await device(server, ring, a.adapter);
    await until(() => synced(A));
    const b = createIdbAdapter(dbNameFor(createAppVault('B').id));
    await device(server, ring, b);
    await until(async () => !!(await b.getNote(n1.id)));

    // 1) Inhalt der Datei in einem anderen Editor geändert (mit neuer Bearbeitungszeit).
    const f1 = (await findNoteFile(a.fs, n1.id))!;
    a.fs.edit(f1.path, JSON.stringify({ ...f1.data, content: JSON.parse(doc('neu von außen')), updatedAt: n1.updatedAt + 5000 }));
    await until(async () => textsOf((await b.getNote(n1.id))!.content) === 'neu von außen');
    expect((await b.getNote(n1.id))?.updatedAt).toBe(n1.updatedAt + 5000);

    // 2) Titel von außen geändert, Bearbeitungszeit unverändert (Handarbeit): kommt trotzdem an.
    const f2 = (await findNoteFile(a.fs, n1.id))!;
    a.fs.edit(f2.path, JSON.stringify({ ...f2.data, title: 'Zwei', content: JSON.parse(doc('von Hand')) }));
    await until(async () => (await b.getNote(n1.id))?.title === 'Zwei' && textsOf((await b.getNote(n1.id))!.content) === 'von Hand');

    // 3) Neue Notiz-Datei von außen angelegt (z. B. von einem Sync-Dienst gebracht).
    const created = { format: 'mitschrift-note', version: 1, id: 'extern-1', title: 'Neu', folder: null, parentId: null, tags: [], starred: false, createdAt: 10, updatedAt: 20, content: JSON.parse(doc('Hallo')) };
    a.fs.edit('.mitschrift/notizen/Neu.mitschrift.json', JSON.stringify(created));
    await until(async () => !!(await b.getNote('extern-1')));
    expect(textsOf((await b.getNote('extern-1'))!.content)).toBe('Hallo');

    // 4) Datei von außen gelöscht: auf dem anderen Gerät ist die Notiz weg (Papierkorb).
    const f4 = (await findNoteFile(a.fs, n1.id))!;
    a.fs.erase(f4.path);
    await until(async () => !(await b.getNote(n1.id)));
    expect((await b.listTrash()).some((t) => t.id === n1.id)).toBe(true);
    // Die andere Notiz ist unberührt.
    expect(await b.getNote('extern-1')).toBeDefined();
    a.stopWatching();
  });

  it('beim Start: Notizen, die bei geschlossener App von außen entstanden sind, gehen in den Sync', async () => {
    const folder = newMemoryFolder();
    const a1 = await folderVault(memoryFs(folder, 'V'));
    const old = await a1.adapter.createNote({ title: 'Alt', content: doc('x') });
    const A1 = await device(server, ring, a1.adapter);
    await until(() => synced(A1));
    A1.vs.stop();
    a1.stopWatching();
    // App zu: neue Datei im Ordner, vorhandene mit neuerer Zeit geändert.
    const fs2 = memoryFs(folder, 'V');
    const f = (await findNoteFile(fs2, old.id))!;
    fs2.edit(f.path, JSON.stringify({ ...f.data, content: JSON.parse(doc('geändert')), updatedAt: old.updatedAt + 1000 }));
    fs2.edit('.mitschrift/notizen/Dazu.mitschrift.json', JSON.stringify({ format: 'mitschrift-note', version: 1, id: 'dazu', title: 'Dazu', folder: null, parentId: null, tags: [], starred: false, createdAt: 1, updatedAt: 2, content: JSON.parse(doc('neu')) }));
    const a2 = await folderVault(fs2);
    await device(server, ring, a2.adapter);
    const b = createIdbAdapter(dbNameFor(createAppVault('B').id));
    await device(server, ring, b);
    await until(async () => textsOf((await b.getNote(old.id))?.content ?? '') === 'geändert' && textsOf((await b.getNote('dazu'))?.content ?? '') === 'neu');
    a2.stopWatching();
  });

  it('Löschen und Wiederherstellen in der App gehen durch den Ordner-Adapter', async () => {
    const a = await folderVault();
    const n = await a.adapter.createNote({ title: 'Weg', content: doc('x') });
    const A = await device(server, ring, a.adapter);
    await until(() => synced(A));
    const b = createIdbAdapter(dbNameFor(createAppVault('B').id));
    const B = await device(server, ring, b);
    await until(async () => !!(await b.getNote(n.id)));
    await b.deleteNote(n.id);
    B.vs.hooks.afterDelete(n.id);
    await until(async () => !(await a.adapter.getNote(n.id)));
    expect((await a.adapter.listTrash()).some((t) => t.id === n.id)).toBe(true);
    const back = await b.restoreNote(n.id);
    B.vs.hooks.afterRestore(back!);
    await until(async () => !!(await a.adapter.getNote(n.id)));
    a.stopWatching();
  });
});

describe('Sync ausschalten: Cloud-Kopie behalten oder löschen', () => {
  /** Server-Zustand und lokale Daten, gegen die `switch.ts` arbeitet. */
  function deps() {
    const calls: string[] = [];
    const state = { spaces: new Set<string>(), failDelete: false };
    const d: SwitchDeps = {
      async createSpace(name) {
        const id = `space-${state.spaces.size + 1}`;
        state.spaces.add(id);
        calls.push(`create:${name}`);
        return id;
      },
      async deleteSpace(id) {
        if (state.failDelete) throw new Error('offline');
        state.spaces.delete(id);
        calls.push(`delete:${id}`);
      },
      async destroyLocal(id) {
        calls.push(`destroyLocal:${id}`);
      },
    };
    return { d, calls, state };
  }

  it('behalten: Gerät trennt sich, die Cloud-Kopie bleibt und andere Geräte syncen weiter; lokale Notizen bleiben', async () => {
    const { d, calls, state } = deps();
    const a = await folderVault();
    const target = { kind: 'folder' as const, adapter: a.adapter };
    const c = await enableFor(d, target, 'Schule');
    expect(await readLink(target)).toEqual(c);
    await expect(enableFor(d, target, 'Schule')).rejects.toThrow(); // schon an
    const n = await a.adapter.createNote({ title: 'Bleibt', content: doc('lokal') });
    const A = await device(server, ring, a.adapter);
    await until(() => synced(A));
    const b = createIdbAdapter(dbNameFor(createAppVault('B').id));
    const B = await device(server, ring, b);
    await until(async () => !!(await b.getNote(n.id)));

    await disableFor(d, target, 'keep', () => A.vs.stop());
    expect(await readLink(target)).toBeNull();
    expect(state.spaces.has(c.spaceId)).toBe(true);
    expect(calls).toEqual(['create:Schule', `destroyLocal:${c.spaceId}`]); // kein Aufruf zum Löschen auf dem Server
    expect(await a.adapter.getNote(n.id)).toBeDefined();

    // B arbeitet weiter, A bekommt nichts mehr.
    await appUpdate(B, n.id, { title: 'Nur B' });
    await until(() => synced(B));
    await new Promise((r) => setTimeout(r, 150));
    expect((await a.adapter.getNote(n.id))?.title).toBe('Bleibt');
    a.stopWatching();
  });

  it('löschen: der Bereich wird auf dem Server gelöscht; scheitert das, bleibt alles verbunden', async () => {
    const { d, calls, state } = deps();
    const target = { kind: 'app' as const, id: 'v-1' };
    const c = await enableFor(d, target, 'Cloud');
    state.failDelete = true;
    await expect(disableFor(d, target, 'delete')).rejects.toThrow('offline');
    expect(await readLink(target)).toEqual(c);
    expect(state.spaces.has(c.spaceId)).toBe(true);
    state.failDelete = false;
    await disableFor(d, target, 'delete');
    expect(state.spaces.size).toBe(0);
    expect(await readLink(target)).toBeNull();
    expect(calls.slice(-2)).toEqual([`delete:${c.spaceId}`, `destroyLocal:${c.spaceId}`]);
    // Nicht verknüpft: nichts zu tun.
    expect(await disableFor(d, target, 'delete')).toBeNull();
  });

  it('anderes Gerät: nach „löschen“ meldet der Server 410, der Vault wird lokal getrennt und die Notizen bleiben', async () => {
    const { d, state } = deps();
    // Gerät B (App-Speicher) ist mit dem Bereich verbunden und hat Notizen.
    const target = { kind: 'app' as const, id: 'b-vault' };
    const c = await enableFor(d, target, 'Cloud');
    const b = createIdbAdapter('b-gone-db');
    const n = await b.createNote({ title: 'Meine Notiz', content: doc('wichtig') });
    // Der Server hat den Bereich gelöscht: jede Anfrage bekommt 410.
    const net = server.client();
    const gone: Transport = {
      async fetchUpdates() {
        throw new HttpStatusError(410);
      },
      async compact() {
        throw new HttpStatusError(410);
      },
      connect(h: ConnectionHandlers) {
        setTimeout(() => h.onDenied(410), 0);
        return { send() {}, close() {} };
      },
    };
    void net;
    const B = await device(server, ring, b, gone);
    await until(() => B.vs.engine.getStatus().denied === 410);
    expect(B.vs.engine.getStatus().conn).toBe('denied');
    // Das tut `handleGone` (index.ts): lokal trennen wie „behalten“, ohne den Server zu fragen.
    state.spaces.add(c.spaceId);
    await disableFor(d, target, 'keep', () => B.vs.stop());
    expect(await readLink(target)).toBeNull();
    expect((await b.getNote(n.id))?.title).toBe('Meine Notiz');
    expect(textsOf((await b.getNote(n.id))!.content)).toBe('wichtig');
  });

  it('Verknüpfung per Zuordnung: Einschalten auf Vault A ändert Vault B nicht', async () => {
    const { d } = deps();
    const t1 = { kind: 'app' as const, id: 'x' };
    const t2 = { kind: 'app' as const, id: 'y' };
    await enableFor(d, t1, 'X');
    expect(await readLink(t2)).toBeNull();
    await writeLink(t2, { spaceId: 'fremd' });
    await disableFor(d, t1, 'keep');
    expect((await readLink(t2))?.spaceId).toBe('fremd');
  });
});

describe('Datensicherheit: Lesefehler, Löschen, Wiederverbinden', () => {
  it('Lesefehler im Ordner zählt nicht als Löschen: Notiz bleibt, solange die Datei noch aufgelistet wird', async () => {
    const fs = memoryFs(newMemoryFolder(), 'F');
    const real = { read: fs.read, modified: fs.modified };
    let mode: 'ok' | 'throw-read' | 'undef-read' | 'throw-modified' | 'undef-modified' = 'ok';
    const flaky = {
      ...fs,
      read: async (path: string) => {
        if (path.startsWith('.mitschrift/notizen/') && mode === 'throw-read') throw new Error('EBUSY');
        if (path.startsWith('.mitschrift/notizen/') && mode === 'undef-read') return undefined;
        return real.read(path);
      },
      modified: async (path: string) => {
        if (path.startsWith('.mitschrift/notizen/') && mode === 'throw-modified') throw new Error('EBUSY');
        if (path.startsWith('.mitschrift/notizen/') && mode === 'undef-modified') return undefined;
        return real.modified(path);
      },
    };
    const adapter = await openFolderAdapter(flaky);
    const stop = adapter.watch();
    const n = await adapter.createNote({ title: 'Wichtig', content: doc('x') });
    const touch = async (i: number) => {
      fs.edit(`anderes-${i}.txt`, String(i)); // weckt die Beobachtung
      await new Promise((r) => setTimeout(r, 450));
    };
    let i = 0;
    for (const m of ['throw-read', 'undef-read', 'throw-modified', 'undef-modified'] as const) {
      mode = m;
      await touch(i++);
      expect(await adapter.getNote(n.id), m).toBeDefined();
    }
    mode = 'ok';
    await touch(i++);
    expect((await adapter.getNote(n.id))?.title).toBe('Wichtig');
    // Wirklich gelöscht (Datei weg): jetzt verschwindet sie.
    const f = (await findNoteFile(fs, n.id))!;
    fs.erase(f.path);
    await until(async () => !(await adapter.getNote(n.id)));
    stop();
  });

  it('Datei kurz weg und wieder da (atomares Speichern): nicht als gelöscht gemeldet; bleibt sie weg, schon', async () => {
    const a = await folderVault();
    const n = await a.adapter.createNote({ title: 'Atom', content: doc('x') });
    const gone = await a.adapter.createNote({ title: 'Wirklich weg', content: doc('y') });
    const A = await device(server, ring, a.adapter);
    await until(() => synced(A));
    const e = A.vs.engine;
    // kurz weg: Adapter meldet die Notiz für eine Weile nicht; danach ist sie wieder da
    const realGet = a.adapter.getNote.bind(a.adapter);
    let hide = true;
    a.adapter.getNote = async (id) => (hide && id === n.id ? undefined : realGet(id));
    setTimeout(() => (hide = false), 5);
    const { reconcileIds } = await import('./reconcile');
    const { createApplier } = await import('./bridge');
    const deps = { engine: e, adapter: () => a.adapter, applier: createApplier(() => e, () => a.adapter), recheckMs: 40 };
    await reconcileIds(deps, [n.id]);
    expect(e.getMeta(n.id)?.deleted).toBe(false);
    // wirklich weg
    const before = Date.now();
    a.adapter.getNote = async (id) => (id === gone.id ? undefined : realGet(id));
    await reconcileIds(deps, [gone.id]);
    expect(e.getMeta(gone.id)?.deleted).toBe(true);
    expect(e.getMeta(gone.id)?.updatedAt).toBeGreaterThanOrEqual(before);
    a.stopWatching();
  });

  it('Beim Start fehlende Datei (bei geschlossener App gelöscht) wird als gelöscht übernommen', async () => {
    const folder = newMemoryFolder();
    const a1 = await folderVault(memoryFs(folder, 'V'));
    const keep = await a1.adapter.createNote({ title: 'Bleibt', content: doc('a') });
    const weg = await a1.adapter.createNote({ title: 'Weg', content: doc('b') });
    const A1 = await device(server, ring, a1.adapter, undefined, { trackVanished: true, dbName: 'vs-keep' });
    await until(() => synced(A1));
    const peek = await SyncDb.open('vs-keep');
    await until(async () => !!(await peek.getMeta('knownNotes'))); // der Stand der bekannten Notizen ist gesichert
    peek.close();
    A1.vs.stop();
    a1.stopWatching();
    const fs2 = memoryFs(folder, 'V');
    fs2.erase((await findNoteFile(fs2, weg.id))!.path);
    const a2 = await folderVault(fs2);
    const A2 = await device(server, ring, a2.adapter, undefined, { trackVanished: true, dbName: 'vs-keep' });
    const b = createIdbAdapter(dbNameFor(createAppVault('B').id));
    await device(server, ring, b);
    // Löschen wartet bewusst eine Nachprüfung (~1 s) ab; unter Last der ganzen Suite braucht das mehr Luft.
    await until(() => A2.vs.engine.getMeta(weg.id)?.deleted === true, 12_000);
    await until(async () => !!(await b.getNote(keep.id)), 12_000);
    // Gerät B kann die Notiz kurz noch vom Server bekommen haben – entscheidend ist, dass das Löschen ankommt.
    await until(async () => !(await b.getNote(weg.id)), 12_000);
    expect((await b.listTrash()).some((t) => t.id === weg.id) || !(await b.getNote(weg.id))).toBe(true);
    expect(await a2.adapter.getNote(weg.id)).toBeUndefined(); // kommt nicht zurück
    a2.stopWatching();
  }, 30_000);
});

describe('„Behalten“ und wieder einschalten: kein zweiter Bereich, keine Duplikate', () => {
  function deps() {
    const state = { spaces: new Set<string>(), created: 0, offline: false };
    const d: SwitchDeps = {
      async createSpace() {
        state.created++;
        const id = `space-${state.created}`;
        state.spaces.add(id);
        return id;
      },
      async deleteSpace(id) {
        state.spaces.delete(id);
      },
      async destroyLocal() {},
      async spaceExists(id) {
        if (state.offline) throw new Error('offline');
        return state.spaces.has(id);
      },
    };
    return { d, state };
  }

  it('App-Speicher: behalten, dann wieder an → derselbe Bereich, nichts Neues angelegt', async () => {
    const { d, state } = deps();
    const t = { kind: 'app' as const, id: 'v-keep' };
    const first = await enableFor(d, t, 'Schule');
    await disableFor(d, t, 'keep');
    expect(await readLink(t)).toBeNull();
    const again = await enableFor(d, t, 'Schule');
    expect(again.spaceId).toBe(first.spaceId);
    expect(again.reconnected).toBe(true);
    expect(state.created).toBe(1);
    // Danach ist der Merker aufgebraucht: aus (löschen) und an → neuer Bereich.
    await disableFor(d, t, 'delete');
    const fresh = await enableFor(d, t, 'Schule');
    expect(fresh.spaceId).not.toBe(first.spaceId);
    expect(state.created).toBe(2);
  });

  it('Ordner: der Merker steht in sync.json; ist die Cloud-Kopie inzwischen weg, wird ein neuer Bereich angelegt; offline legt nichts an', async () => {
    const { d, state } = deps();
    const a = await folderVault();
    const t = { kind: 'folder' as const, adapter: a.adapter };
    const first = await enableFor(d, t, 'Ordner');
    await disableFor(d, t, 'keep');
    expect(await a.adapter.readKeptSpace()).toBe(first.spaceId);
    state.offline = true;
    await expect(enableFor(d, t, 'Ordner')).rejects.toThrow('offline'); // ungeklärt: nichts Neues anlegen
    expect(state.created).toBe(1);
    expect(await readLink(t)).toBeNull();
    state.offline = false;
    state.spaces.clear(); // Cloud-Kopie wurde woanders gelöscht
    const next = await enableFor(d, t, 'Ordner');
    expect(next.spaceId).not.toBe(first.spaceId);
    expect(await a.adapter.readKeptSpace()).toBeNull();
    a.stopWatching();
  });

  it('Lesefehler der Verknüpfung: „Sync einschalten“ legt keinen Bereich an', async () => {
    const { d, state } = deps();
    const a = await folderVault();
    const t = { kind: 'folder' as const, adapter: a.adapter };
    a.fs.folder.files.set(SYNC_LINK_PATH, { text: new Blob(['{kaputt']), mtime: 9 });
    await expect(enableFor(d, t, 'X')).rejects.toThrow(/ließ sich nicht lesen/);
    expect(state.created).toBe(0);
    await expect(disableFor(d, t, 'keep')).rejects.toThrow();
    a.stopWatching();
  });

  it('Wiederverbinden gleicht ohne Duplikate ab: dieselben Notizen, lokal und in der Cloud', async () => {
    const { d } = deps();
    const a = await folderVault();
    const t = { kind: 'folder' as const, adapter: a.adapter };
    const n1 = await a.adapter.createNote({ title: 'Eins', content: doc('a') });
    await a.adapter.createNote({ title: 'Zwei', content: doc('b') });
    await enableFor(d, t, 'Ordner');
    const A = await device(server, ring, a.adapter, undefined, { dbName: 'rc-1' });
    await until(() => synced(A));
    const b = createIdbAdapter(dbNameFor(createAppVault('B').id));
    const B = await device(server, ring, b);
    await until(async () => (await b.listNotes()).length === 2);
    // Trennen mit „behalten“, nebenher eine neue Notiz hier und eine auf B.
    await disableFor(d, t, 'keep', () => A.vs.stop());
    await a.adapter.createNote({ title: 'Nur lokal', content: doc('c') });
    await appUpdate(B, n1.id, { title: 'Eins (B)' });
    await until(() => synced(B));
    // Wieder an: gleicher Bereich, frischer lokaler Sync-Zustand.
    const again = await enableFor(d, t, 'Ordner');
    expect(again.reconnected).toBe(true);
    const A2 = await device(server, ring, a.adapter, undefined, { dbName: 'rc-2' });
    await until(() => synced(A2));
    await until(async () => (await b.listNotes()).length === 3);
    await new Promise((r) => setTimeout(r, 150));
    const titles = async (x: StorageAdapter) => (await x.listNotes()).map((n) => n.title).sort();
    expect((await a.adapter.listNotes()).length).toBe(3);
    expect((await b.listNotes()).length).toBe(3);
    expect(A2.vs.engine.noteIds().length).toBe(3);
    expect(await titles(a.adapter)).toEqual(await titles(b));
    a.stopWatching();
  });
});

const sideNote = (id: string, body: string, pos = 0) => ({ id, pos, dy: 0, side: 'right', style: 'card', color: 'yellow', title: '', body, tags: [] });
const withNotes = (notes: object[], ...lines: string[]) => JSON.stringify({ ...JSON.parse(doc(...lines)), sideNotes: notes });
const sideOf = async (d: Device, id: string) => {
  const content = (await d.adapter.getNote(id))?.content;
  return content ? ((JSON.parse(content).sideNotes ?? []) as { id: string; body: string; pos: number }[]) : [];
};

describe('Randnotizen und Kommentare im Vault-Sync', () => {
  const pair = async (content: string) => {
    const a = await device(server, ring, createIdbAdapter(`side-a-${dbSeq++}`));
    const note = await a.adapter.createNote({ title: 'N', content });
    a.vs.hooks.afterCreate(note);
    await until(() => a.vs.engine.hasNote(note.id) && synced(a));
    const b = await device(server, ring, createIdbAdapter(`side-b-${dbSeq++}`));
    await until(async () => !!(await b.adapter.getNote(note.id))?.content);
    return { a, b, id: note.id };
  };

  it('kommen auf dem zweiten Gerät an, mit Anker am selben Block', async () => {
    // „eins“ ist 6 Positionen lang: pos 6 ist der zweite Block.
    const { b, id } = await pair(withNotes([sideNote('s1', 'Merke', 6)], 'eins', 'zwei'));
    expect(await sideOf(b, id)).toMatchObject([{ id: 's1', body: 'Merke', pos: 6 }]);
  });

  it('Anker wandert mit, wenn davor ein Block dazukommt', async () => {
    const { a, b, id } = await pair(withNotes([sideNote('s1', 'Merke', 6)], 'eins', 'zwei'));
    await a.vs.engine.replaceContent(id, doc('neu davor', 'eins', 'zwei'));
    // „neu davor“ (11) + „eins“ (6)
    await until(async () => (await sideOf(b, id))[0]?.pos === 17);
  });

  it('vor diesem Stand hochgeladene Notizen reichen ihre Randnotizen nach', async () => {
    const { a, b, id } = await pair(doc('eins'));
    await a.adapter.updateNote(id, { content: withNotes([sideNote('alt', 'von früher')], 'eins') });
    await a.vs.engine.addMissingSideNotes(id, (await a.adapter.getNote(id))!.content);
    await until(async () => (await sideOf(b, id))[0]?.body === 'von früher');
  });

  it('Gelöschtes bleibt gelöscht, auch wenn ein veralteter Stand es noch kennt', async () => {
    const { a, b, id } = await pair(withNotes([sideNote('s1', 'weg damit')], 'eins'));
    const d = await a.vs.engine.openNote(id);
    d.doc.getMap('sideNotes').set('s1', null);
    d.release();
    await until(async () => (await sideOf(b, id)).length === 0);
    await a.vs.engine.addMissingSideNotes(id, withNotes([sideNote('s1', 'weg damit')], 'eins'));
    expect(await a.vs.engine.readContent(id)).not.toContain('weg damit');
  });

  it('ein veralteter gespeicherter Stand dreht eine neuere Änderung nicht zurück', async () => {
    const { a, id } = await pair(withNotes([sideNote('s1', 'alt')], 'eins'));
    const d = await a.vs.engine.openNote(id);
    d.doc.getMap('sideNotes').set('s1', sideNote('s1', 'neu'));
    d.release();
    await a.vs.engine.replaceContent(id, withNotes([sideNote('s1', 'alt')], 'eins geändert'));
    expect(await a.vs.engine.readContent(id)).toContain('neu');
    expect(await a.vs.engine.readContent(id)).not.toContain('"alt"');
  });
});

describe('Ordnerliste', () => {
  /** Ordnerliste in der App ändern (wie `storage.saveFolders`). */
  const save = async (d: Device, list: FolderDef[]) => {
    await d.adapter.saveFolders(list);
    d.vs.hooks.afterFolders!();
  };
  const looks = async (a: StorageAdapter) => JSON.stringify((await a.listFolders()).sort((x, y) => x.path.localeCompare(y.path)));
  const idb = () => createIdbAdapter(dbNameFor(createAppVault('Ordner').id));
  const shows = (a: StorageAdapter, list: FolderDef[]) => until(async () => (await looks(a)) === JSON.stringify(list));

  it('Name, Symbol und Farbe kommen an; Ändern, Umbenennen und Löschen laufen in beide Richtungen', async () => {
    const a = (await folderVault()).adapter;
    await a.saveFolders([{ path: 'Leer' }, { path: 'Schule', icon: 'brain', color: 'violet' }]);
    const A = await device(server, ring, a);
    await until(() => synced(A));
    const B = await device(server, ring, idb());
    await shows(B.adapter, [{ path: 'Leer' }, { path: 'Schule', icon: 'brain', color: 'violet' }]);

    await save(B, [{ path: 'Leer' }, { path: 'Uni', icon: 'brain', color: '#123456' }]);
    await shows(a, [{ path: 'Leer' }, { path: 'Uni', icon: 'brain', color: '#123456' }]);
    await save(A, []);
    await shows(B.adapter, []);
  });

  it('Beitreten: gleicher Ordner auf beiden Geräten behält das Aussehen, eigene Ordner kommen dazu', async () => {
    const a = idb();
    await a.saveFolders([{ path: 'Schule', icon: 'brain', color: 'violet' }]);
    const A = await device(server, ring, a);
    await until(() => synced(A));
    const b = idb();
    await b.saveFolders([{ path: 'Privat', color: 'red' }, { path: 'Schule' }]);
    await device(server, ring, b);
    const all = [{ path: 'Privat', color: 'red' }, { path: 'Schule', icon: 'brain', color: 'violet' }];
    await shows(b, all);
    await shows(a, all);
  });

  it('Bei ausgeschaltetem Sync geändert: nach dem Neustart geht die Änderung hoch, fremde Änderungen bleiben', async () => {
    const a = idb();
    await a.saveFolders([{ path: 'A' }, { path: 'B' }]);
    const A = await device(server, ring, a, undefined, { dbName: 'folders-restart' });
    const B = await device(server, ring, idb());
    await shows(B.adapter, [{ path: 'A' }, { path: 'B' }]);
    await until(() => synced(A));
    await A.vs.engine.flushPersist();
    A.vs.stop();
    await a.saveFolders([{ path: 'A', color: 'red' }, { path: 'B' }]);
    await save(B, [{ path: 'A' }, { path: 'B', icon: 'star' }]);
    await until(() => synced(B));
    await device(server, ring, a, undefined, { dbName: 'folders-restart' });
    const all = [{ path: 'A', color: 'red' }, { path: 'B', icon: 'star' }];
    await shows(a, all);
    await shows(B.adapter, all);
  });

  it('Verlorene Ordnerliste löscht nichts auf den anderen Geräten, sondern kommt zurück', async () => {
    const a = idb();
    const list = [{ path: 'Schule', color: 'red' }];
    await a.saveFolders(list);
    const A = await device(server, ring, a, undefined, { dbName: 'folders-lost' });
    await until(() => synced(A));
    await A.vs.engine.flushPersist();
    A.vs.stop();
    await a.saveFolders([]);
    await device(server, ring, a, undefined, { dbName: 'folders-lost' });
    await shows(a, list);
  });

  it('Änderung wiegt mehr als Löschen; bei doppelter Änderung gilt der Bereich', () => {
    expect(mergeFolder(undefined, { color: 'red' }, {})).toEqual({ color: 'red' });
    expect(mergeFolder({ color: 'red' }, undefined, {})).toEqual({ color: 'red' });
    expect(mergeFolder({ color: 'red' }, { color: 'blue' }, {})).toEqual({ color: 'blue' });
    expect(mergeFolder({}, undefined, {})).toBeUndefined();
  });
});

describe('Tag-Liste', () => {
  const idb = () => createIdbAdapter(dbNameFor(createAppVault('Tags').id));
  const tag = (id: string, name: string, color: TagColor, createdAt: number): Tag => ({ id, name, color, createdAt });
  const list = async (a: StorageAdapter) => (await a.listTags()).map((t) => `${t.id}:${t.name}:${t.color}`).sort().join(' ');
  const shows = (a: StorageAdapter, want: string) =>
    until(async () => (await list(a)) === want).catch(async () => expect(await list(a)).toBe(want));
  const noteTags = (a: StorageAdapter, id: string, want: string[]) =>
    until(async () => JSON.stringify((await a.getNote(id))?.tags) === JSON.stringify(want)).catch(async () => expect((await a.getNote(id))?.tags).toEqual(want));
  /** Wie in der App: Speicher ändern und dem Sync melden (siehe `storage/index.ts`). */
  const app = (d: Device) => ({
    update: async (id: string, patch: TagPatch) => (await d.adapter.updateTag(id, patch), d.vs.hooks.afterTags!()),
    del: async (id: string) => (await d.adapter.deleteTag(id), d.vs.hooks.afterTags!()),
    merge: async (from: string, to: string) => (await d.adapter.mergeTag(from, to), d.vs.hooks.afterTags!([from, to])),
  });
  const stop = async (d: Device) => {
    await until(() => synced(d));
    await d.vs.engine.flushPersist();
    d.vs.stop();
  };
  const restart = (a: StorageAdapter, dbName: string) => device(server, ring, a, undefined, { dbName });

  it('Name und Farbe kommen mit derselben ID an (Ordner-Vault und App-Speicher); Umbenennen, Farbe und Löschen laufen in beide Richtungen', async () => {
    const a = (await folderVault()).adapter;
    await a.putTags([tag('m', 'Mathe', 'blue', 1), tag('p', 'Physik', 'red', 2)]);
    const n = await a.createNote({ title: 'N', content: doc('x'), tags: ['m', 'p'] });
    const A = await device(server, ring, a);
    const B = await device(server, ring, idb());
    await shows(B.adapter, 'm:Mathe:blue p:Physik:red');
    await noteTags(B.adapter, n.id, ['m', 'p']);

    await app(B).update('m', { name: 'Analysis', color: 'teal' });
    await shows(a, 'm:Analysis:teal p:Physik:red');
    await app(A).del('p');
    await shows(B.adapter, 'm:Analysis:teal');
    await noteTags(B.adapter, n.id, ['m']);
    expect((await B.adapter.getNote(n.id))?.updatedAt).toBe(n.updatedAt); // keine Bearbeitung der Notiz
  });

  it('Gleichnamige Tags zweier Geräte werden eins (das ältere bleibt), die Notizen beider Geräte ziehen mit', async () => {
    const a = idb();
    await a.putTags([tag('a1', 'Mathe', 'blue', 200)]);
    const na = await a.createNote({ title: 'A', content: doc('a'), tags: ['a1'] });
    const A = await device(server, ring, a);
    await until(() => synced(A));
    const b = (await folderVault()).adapter;
    await b.putTags([tag('b1', ' mathe', 'red', 100), tag('b2', 'Bio', 'green', 300)]);
    const nb = await b.createNote({ title: 'B', content: doc('b'), tags: ['b1', 'b2'] });
    await device(server, ring, b);
    for (const x of [a, b]) {
      await shows(x, 'b1: mathe:red b2:Bio:green');
      await noteTags(x, na.id, ['b1']);
      await noteTags(x, nb.id, ['b1', 'b2']);
    }
  });

  it('Zusammenführen: auch eine offline mit dem alten Tag versehene Notiz landet beim neuen', async () => {
    const a = idb();
    await a.putTags([tag('x', 'Ana', 'blue', 1), tag('y', 'Analysis', 'red', 2)]);
    const n = await a.createNote({ title: 'N', content: doc('x'), tags: ['x', 'y'] });
    const A = await device(server, ring, a);
    const b = idb();
    const B = await restart(b, 'tags-merge');
    await shows(b, 'x:Ana:blue y:Analysis:red');
    await noteTags(b, n.id, ['x', 'y']);
    await stop(B);
    const late = await b.createNote({ title: 'Spät', content: doc('s'), tags: ['x'] });
    await app(A).merge('x', 'y');
    await until(() => synced(A));
    await restart(b, 'tags-merge');
    for (const x of [a, b]) {
      await shows(x, 'y:Analysis:red');
      await noteTags(x, n.id, ['y']);
      await noteTags(x, late.id, ['y']);
    }
  });

  it('Ohne laufenden Sync gleichnamig Zusammengeführtes verliert keine Verweise', async () => {
    const a = idb();
    await a.putTags([tag('x', 'Bio', 'blue', 1), tag('y', 'Chemie', 'red', 2)]);
    const n = await a.createNote({ title: 'N', content: doc('x'), tags: ['y'] });
    const A = await restart(a, 'tags-dedupe');
    const B = await device(server, ring, idb());
    await noteTags(B.adapter, n.id, ['y']);
    await stop(A);
    // Anderswo entstand ein gleichnamiges Tag; das Aufräumen beim Start (dedupeTags) vereint beide, bevor der Sync läuft.
    await a.putTags([tag('z', 'chemie', 'green', 1)]);
    await a.mergeTag('y', 'z');
    await restart(a, 'tags-dedupe');
    await shows(B.adapter, 'x:Bio:blue z:chemie:green');
    await noteTags(B.adapter, n.id, ['z']);
    await noteTags(a, n.id, ['z']);
  });

  it('Gleichzeitig andersherum zusammengeführt: beide Geräte behalten dasselbe Tag', async () => {
    const a = idb();
    await a.putTags([tag('x', 'Eins', 'blue', 1), tag('y', 'Zwei', 'red', 2)]);
    const n = await a.createNote({ title: 'N', content: doc('x'), tags: ['x', 'y'] });
    const A = await restart(a, 'tags-ring-a');
    const b = idb();
    const B = await device(server, ring, b);
    await noteTags(b, n.id, ['x', 'y']);
    await shows(b, 'x:Eins:blue y:Zwei:red');
    await Promise.all([app(A).merge('x', 'y'), app(B).merge('y', 'x')]);
    await until(async () => synced(A) && synced(B) && (await list(a)) !== '' && (await list(a)) === (await list(b)));
    await new Promise((r) => setTimeout(r, 100));
    expect((await a.listTags()).length).toBe(1);
    expect(await list(a)).toBe(await list(b));
    const left = (await a.listTags()).map((t) => t.id);
    await noteTags(a, n.id, left);
    await noteTags(b, n.id, left);
  });

  it('Verlorene Tag-Liste löscht nichts auf den anderen Geräten, sondern kommt zurück', async () => {
    const a = idb();
    await a.putTags([tag('m', 'Mathe', 'blue', 1)]);
    const A = await restart(a, 'tags-lost');
    await stop(A);
    await a.deleteTag('m');
    await restart(a, 'tags-lost');
    await shows(a, 'm:Mathe:blue');
  });

  it('Änderung wiegt mehr als Löschen; Name und Farbe werden einzeln zusammengeführt', () => {
    const t = (name: string, color: TagColor) => ({ name, color, createdAt: 1 });
    const base = t('A', 'blue');
    expect(mergeTagLook(undefined, t('B', 'blue'), base)).toEqual(t('B', 'blue'));
    expect(mergeTagLook(t('B', 'blue'), undefined, base)).toEqual(t('B', 'blue'));
    expect(mergeTagLook(t('B', 'blue'), t('A', 'red'), base)).toEqual(t('B', 'red'));
    expect(mergeTagLook(t('B', 'blue'), t('C', 'blue'), base)).toEqual(t('C', 'blue'));
    expect(mergeTagLook(base, undefined, base)).toBeUndefined();
  });
});
