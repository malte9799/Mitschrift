import 'fake-indexeddb/auto';
import '@/test/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Schema } from '@tiptap/pm/model';
import { FakeShareServer } from '../../server/test/fakeShare';
import { createIdbAdapter } from '@/storage/idbAdapter';
import type { StorageAdapter } from '@/storage/types';
import { generateKeyPair } from './keys';
import { fromBase64Url, generateSecret, toBase64Url } from './crypto';
import { SyncDb } from './db';
import { FIELD } from './engine';
import { LocalNotes } from './localNotes';
import { subtreeIds } from './noteSource';
import {
  SHARE_TREE,
  ShareSession,
  buildInvitedUrl,
  buildShareUrl,
  hashWriteSecret,
  newShareCredentials,
  parseShareFragment,
  shareKeyRing,
  shareNoteKey,
  type ShareEntry,
  type TreeEntry,
} from './share';
import { decryptShareTitle, encryptShareTitle, openShareKey, sealShareKey } from './shareKeys';
import { ShareRelay } from './shareRelay';
import { localRegistry, moveEntries, copyEntries, type RegistryStorage } from './shareRegistry';

vi.mock('@/storage/vault/mirror', () => ({ buildMirror: async () => '' }));

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', toDOM: () => ['p', 0] }, text: {} } });
const doc = (...lines: string[]) => JSON.stringify({ type: 'doc', content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const textsOf = (json: string) => (json ? (JSON.parse(json).content as { content?: { text: string }[] }[]).map((p) => p.content?.[0]?.text ?? '') : []);
const paragraphs = (d: Y.Doc) => d.getXmlFragment(FIELD).toArray().map((p) => (p as Y.XmlElement).toString().replace(/<[^>]+>/g, ''));
const type = (d: Y.Doc, text: string) => {
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [new Y.XmlText(text)]);
  d.getXmlFragment(FIELD).push([p]);
};

async function until(cond: () => boolean | Promise<boolean>, ms = 4000) {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error('Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 10));
  }
}

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((f) => f()));
let seq = 0;

const memoryStorage = (): RegistryStorage & { text: string | null } => {
  const s = {
    text: null as string | null,
    read: async () => s.text,
    write: async (t: string | null) => void (s.text = t),
  };
  return s;
};

/** Ein Vault ohne Sync: IndexedDB-Speicher, Teilen-Quelle und Vermittlung zu den (Fake-)Räumen. */
async function vault(servers: Map<string, FakeShareServer>, o: { dbName?: string; storage?: ReturnType<typeof memoryStorage> } = {}) {
  const adapter: StorageAdapter = createIdbAdapter(o.dbName ?? `share-vault-${seq++}`);
  const changed: { fn: (id: string) => void } = { fn: () => undefined };
  const syncDb = await SyncDb.open(`share-db-${o.dbName ?? seq++}`);
  const notes = new LocalNotes({ adapter: () => adapter, db: syncDb, schema: async () => schema, listen: (cb) => ((changed.fn = cb.changed), () => undefined) });
  const storage = o.storage ?? memoryStorage();
  const registry = await localRegistry(storage);
  const relay = new ShareRelay({ source: notes, registry, canRelay: () => true, backoff: [10], transport: (id) => servers.get(id)!.client({ relay: true }) });
  relay.start();
  closers.push(() => (relay.stop(), notes.stop()));
  return {
    adapter,
    notes,
    registry,
    relay,
    storage,
    changed: (id: string) => changed.fn(id),
    /** Wie `storage.updateNote`: Speicher ändern, dann den Hook melden. */
    async edit(id: string, content: string) {
      await adapter.updateNote(id, { content });
      changed.fn(id);
    },
    async add(init: { title?: string; content?: string; parentId?: string | null }) {
      const n = await adapter.createNote(init);
      changed.fn(n.id);
      return n;
    },
  };
}

function entry(c: { key: string; writeSecret?: string }, noteId: string, o: Partial<ShareEntry> = {}): ShareEntry {
  return { noteId, key: c.key, role: c.writeSecret ? 'edit' : 'read', createdAt: 1, kind: 'note', access: c.writeSecret ? 'link_edit' : 'link_read', keyVersion: 1, ...(c.writeSecret ? { writeSecret: c.writeSecret } : {}), ...o };
}

async function guestOf(server: FakeShareServer, key: string, o: { writeSecret?: string; member?: string; keyVersion?: number } = {}) {
  const s = new ShareSession({ keys: await shareKeyRing(key), transport: server.client(o), backoff: [10] });
  closers.push(() => s.stop());
  s.start();
  return s;
}

beforeEach(() => {
  seq += 1;
});

describe('Teilen in einem Vault ohne Sync', () => {
  it('Besitzer teilt eine Notiz: Gast liest, Änderungen laufen in beide Richtungen; der Vault bleibt die Wahrheit', async () => {
    const c = newShareCredentials('edit');
    const server = new FakeShareServer(c.writeSecret!, 'link_edit');
    const v = await vault(new Map([[c.shareId, server]]));
    const n = await v.add({ title: 'Mathe', content: doc('Start') });
    await v.notes.ready;
    // Teilen: Eintrag in die lokale Liste, die Vermittlung startet von selbst.
    v.registry.set(c.shareId, entry(c, n.id));
    await until(() => v.relay.sessions().get(c.shareId)?.getStatus().synced === true);

    const guest = await guestOf(server, c.key, { writeSecret: c.writeSecret });
    await until(() => guest.getStatus().synced && paragraphs(guest.doc).length === 1);
    expect(paragraphs(guest.doc)).toEqual(['Start']);
    expect(guest.title).toBe('Mathe');

    // Vault → Gast (Speichern im Editor)
    await v.edit(n.id, doc('Start', 'Vom Besitzer'));
    await until(() => paragraphs(guest.doc).length === 2);
    expect(paragraphs(guest.doc)).toEqual(['Start', 'Vom Besitzer']);

    // Gast → Vault (der Vault wird zurückgeschrieben)
    expect(guest.getStatus().role).toBe('editor');
    type(guest.doc, 'Vom Gast');
    await until(async () => textsOf((await v.adapter.getNote(n.id))!.content).length === 3, 5000);
    expect(textsOf((await v.adapter.getNote(n.id))!.content)).toEqual(['Start', 'Vom Besitzer', 'Vom Gast']);
  });

  it('Lese-Zugriff: der Gast schreibt nichts in den Vault', async () => {
    const c = newShareCredentials('read');
    const server = new FakeShareServer(null, 'link_read');
    const v = await vault(new Map([[c.shareId, server]]));
    const n = await v.add({ title: 'Nur lesen', content: doc('Original') });
    v.registry.set(c.shareId, entry(c, n.id));
    const guest = await guestOf(server, c.key);
    await until(() => paragraphs(guest.doc).length === 1);
    type(guest.doc, 'Versuch');
    await new Promise((r) => setTimeout(r, 200));
    expect(textsOf((await v.adapter.getNote(n.id))!.content)).toEqual(['Original']);
  });

  it('Neustart: der Stand bleibt erhalten, nichts wird doppelt (Gast und Raum haben die Geschichte)', async () => {
    const c = newShareCredentials('edit');
    const server = new FakeShareServer(c.writeSecret!, 'link_edit');
    const storage = memoryStorage();
    const servers = new Map([[c.shareId, server]]);
    const v = await vault(servers, { dbName: 'neustart', storage });
    const n = await v.add({ title: 'Neustart', content: doc('Eins') });
    v.registry.set(c.shareId, entry(c, n.id));
    await until(() => v.relay.sessions().get(c.shareId)?.getStatus().synced === true);
    const guest = await guestOf(server, c.key, { writeSecret: c.writeSecret });
    await until(() => paragraphs(guest.doc).length === 1);
    type(guest.doc, 'Zwei');
    await until(async () => textsOf((await v.adapter.getNote(n.id))!.content).length === 2, 5000);
    // gesichert wird nach kurzer Pause
    await new Promise((r) => setTimeout(r, 600));

    // App schließen und wieder öffnen: gleicher Vault-Speicher, gleiche Liste.
    closers.splice(0).forEach((f) => f());
    const v2 = await vault(servers, { dbName: 'neustart', storage });
    await until(() => v2.relay.sessions().get(c.shareId)?.getStatus().synced === true);
    // während die App aus war, wurde in einem anderen Editor geändert
    await v2.adapter.updateNote(n.id, { content: doc('Eins', 'Zwei', 'Drei') });
    const guest2 = await guestOf(server, c.key, { writeSecret: c.writeSecret });
    await until(() => guest2.getStatus().synced);
    await v2.edit(n.id, doc('Eins', 'Zwei', 'Drei'));
    await until(() => paragraphs(guest2.doc).length === 3);
    await new Promise((r) => setTimeout(r, 200));
    expect(paragraphs(guest2.doc)).toEqual(['Eins', 'Zwei', 'Drei']);
    expect(textsOf((await v2.adapter.getNote(n.id))!.content)).toEqual(['Eins', 'Zwei', 'Drei']);
  });

  it('Titel-Änderung kommt beim Gast an und wird für die Liste gemeldet', async () => {
    const c = newShareCredentials('read');
    const server = new FakeShareServer(null, 'link_read');
    const titles: string[] = [];
    const adapter = createIdbAdapter(`share-title-${seq}`);
    const changed = { fn: (_id: string) => undefined as void };
    const notes = new LocalNotes({ adapter: () => adapter, db: await SyncDb.open(`t-${seq}`), schema: async () => schema, listen: (cb) => ((changed.fn = cb.changed), () => undefined) });
    const registry = await localRegistry(memoryStorage());
    const relay = new ShareRelay({ source: notes, registry, canRelay: () => true, backoff: [10], transport: () => server.client({ relay: true }), onTitle: (_i, _e, t) => titles.push(t) });
    relay.start();
    closers.push(() => (relay.stop(), notes.stop()));
    const n = await adapter.createNote({ title: 'Alt', content: doc('x') });
    changed.fn(n.id);
    registry.set(c.shareId, entry(c, n.id));
    const guest = await guestOf(server, c.key);
    await until(() => guest.title === 'Alt');
    await adapter.updateNote(n.id, { title: 'Neu' });
    changed.fn(n.id);
    await until(() => guest.title === 'Neu');
    expect(titles).toEqual(['Alt', 'Neu']);
  });
});

describe('Ordner teilen', () => {
  it('Verzeichnis und Notizen kommen an, später angelegte Unterseiten und Titeländerungen auch; gelöschte verschwinden', async () => {
    const c = newShareCredentials('read');
    const server = new FakeShareServer(null, 'link_read', true);
    const v = await vault(new Map([[c.shareId, server]]));
    const root = await v.add({ title: 'Fach', content: doc('Übersicht') });
    const a = await v.add({ title: 'Kapitel A', content: doc('Text A'), parentId: root.id });
    const fremd = await v.add({ title: 'Anderes', content: doc('nicht geteilt') });
    await v.notes.ready;
    v.registry.set(c.shareId, entry(c, root.id, { kind: 'folder' }));

    const guest = await guestOf(server, c.key);
    const tree = () => [...guest.doc.getMap<TreeEntry>(SHARE_TREE).entries()].map(([id, e]) => [id, e.title, e.parentId]);
    await until(() => tree().length === 2);
    expect(tree().sort()).toEqual([[a.id, 'Kapitel A', root.id], [root.id, 'Fach', null]].sort());
    expect(guest.title).toBe('Fach');
    await until(() => guest.hasDoc(shareNoteKey(a.id)) && paragraphs(guest.getDoc(shareNoteKey(a.id))).length === 1);
    expect(paragraphs(guest.getDoc(shareNoteKey(a.id)))).toEqual(['Text A']);
    expect(tree().some(([id]) => id === fremd.id)).toBe(false);

    // später hinzugefügt (auch eine Ebene tiefer)
    const b = await v.add({ title: 'Kapitel B', content: doc('Text B'), parentId: a.id });
    await until(() => tree().length === 3);
    await until(() => guest.hasDoc(shareNoteKey(b.id)) && paragraphs(guest.getDoc(shareNoteKey(b.id))).length === 1);
    expect(paragraphs(guest.getDoc(shareNoteKey(b.id)))).toEqual(['Text B']);
    expect(guest.doc.getMap<TreeEntry>(SHARE_TREE).get(b.id)).toEqual({ title: 'Kapitel B', parentId: a.id });

    // Änderung in einer Unterseite
    await v.edit(a.id, doc('Text A', 'mehr'));
    await until(() => paragraphs(guest.getDoc(shareNoteKey(a.id))).length === 2);

    // Umbenennen: das Verzeichnis zieht nach
    await v.adapter.updateNote(b.id, { title: 'B neu' });
    v.changed(b.id);
    await until(() => guest.doc.getMap<TreeEntry>(SHARE_TREE).get(b.id)?.title === 'B neu');
    // Löschen: die Notiz verschwindet aus dem Verzeichnis
    await v.adapter.deleteNote(b.id);
    v.changed(b.id);
    await until(() => !guest.doc.getMap<TreeEntry>(SHARE_TREE).has(b.id));
    expect(subtreeIds(v.notes, root.id)).toEqual([root.id, a.id]);
  });

  it('unterschiedliche Rollen auf dem Server: Ordner-Raum hält mehrere Dokumente', async () => {
    const c = newShareCredentials('edit');
    const server = new FakeShareServer(c.writeSecret!, 'link_edit', true);
    const v = await vault(new Map([[c.shareId, server]]));
    const root = await v.add({ title: 'Fach', content: doc('R') });
    const kid = await v.add({ title: 'Kind', content: doc('K'), parentId: root.id });
    v.registry.set(c.shareId, entry(c, root.id, { kind: 'folder' }));
    const guest = await guestOf(server, c.key, { writeSecret: c.writeSecret });
    await until(() => guest.hasDoc(shareNoteKey(kid.id)) && paragraphs(guest.getDoc(shareNoteKey(kid.id))).length === 1);
    // Der Gast bearbeitet die Unterseite: der Vault bekommt es.
    type(guest.getDoc(shareNoteKey(kid.id)), 'vom Gast');
    await until(async () => textsOf((await v.adapter.getNote(kid.id))!.content).length === 2, 5000);
    expect(textsOf((await v.adapter.getNote(kid.id))!.content)).toEqual(['K', 'vom Gast']);
    expect(textsOf((await v.adapter.getNote(root.id))!.content)).toEqual(['R']);
  });
});

describe('Registry', () => {
  it('lokale Liste überlebt einen Neustart; Einträge wandern in den Bereich und zurück', async () => {
    const st = memoryStorage();
    const a = await localRegistry(st);
    const c = newShareCredentials('read');
    a.set(c.shareId, entry(c, 'n1'));
    await new Promise((r) => setTimeout(r, 20));
    expect(JSON.parse(st.text!).shares[c.shareId].noteId).toBe('n1');
    const again = await localRegistry(st);
    expect(again.list().map((i) => i.shareId)).toEqual([c.shareId]);
    const cloud = await localRegistry(memoryStorage());
    moveEntries(again, cloud);
    expect(again.list()).toEqual([]);
    expect(cloud.list().length).toBe(1);
    const back = await localRegistry(memoryStorage());
    copyEntries(cloud, back);
    expect(back.list().length).toBe(1);
    expect(cloud.list().length).toBe(1);
    again.remove(c.shareId);
    await new Promise((r) => setTimeout(r, 20));
    expect(st.text).toBeNull();
  });
});

describe('Personen, Zugriff und Rotation', () => {
  it('Eingeladene Person: Schlüssel versiegelt, nur sie kann ihn öffnen; sie liest und bearbeitet nach Rolle', async () => {
    const owner = newShareCredentials('read');
    const server = new FakeShareServer(null, 'invited');
    const anna = generateKeyPair();
    const ben = generateKeyPair();
    const v = await vault(new Map([[owner.shareId, server]]));
    const n = await v.add({ title: 'Privat', content: doc('Geheim') });
    v.registry.set(owner.shareId, entry(owner, n.id, { access: 'invited' }));
    await until(() => v.relay.sessions().get(owner.shareId)?.getStatus().synced === true);

    const sealed = await sealShareKey(anna.publicKey, owner.key, owner.shareId, 1);
    // Der Server sieht nur Versiegeltes: ohne den privaten Schlüssel ist der Freigabe-Schlüssel nicht zu holen.
    expect(sealed).not.toContain(owner.key);
    await expect(openShareKey(ben.privateKey, sealed, owner.shareId, 1)).rejects.toThrow();
    await expect(openShareKey(anna.privateKey, sealed, owner.shareId, 2)).rejects.toThrow();
    await expect(openShareKey(anna.privateKey, sealed, 'AndereFreigabe00000000', 1)).rejects.toThrow();
    const key = await openShareKey(anna.privateKey, sealed, owner.shareId, 1);
    expect(key).toBe(owner.key);

    // Nur mit Link: abgelehnt, mit dem Hinweis „nur Eingeladene“.
    const linkOnly = await guestOf(server, owner.key);
    await until(() => linkOnly.getStatus().conn === 'invite-only');

    server.members.set('anna', 'viewer');
    const reader = await guestOf(server, key, { member: 'anna' });
    await until(() => paragraphs(reader.doc).length === 1);
    expect(reader.getStatus().role).toBe('viewer');
    type(reader.doc, 'Versuch');
    await new Promise((r) => setTimeout(r, 150));
    expect(textsOf((await v.adapter.getNote(n.id))!.content)).toEqual(['Geheim']);

    // Rolle geändert: Bearbeiten
    server.members.set('anna', 'editor');
    const editor = await guestOf(server, key, { member: 'anna' });
    await until(() => editor.getStatus().role === 'editor' && paragraphs(editor.doc).length >= 1);
    type(editor.doc, 'Von Anna');
    await until(async () => textsOf((await v.adapter.getNote(n.id))!.content).includes('Von Anna'), 5000);
  });

  it('Entfernen mit Rotation: die entfernte Person liest Neues nicht mehr, der alte Link ist tot, die übrigen lesen weiter', async () => {
    const c = newShareCredentials('read');
    const server = new FakeShareServer(null, 'link_read');
    const servers = new Map([[c.shareId, server]]);
    const v = await vault(servers);
    const n = await v.add({ title: 'Rotation', content: doc('Vorher') });
    v.registry.set(c.shareId, entry(c, n.id, { access: 'link_read' }));
    await until(() => v.relay.sessions().get(c.shareId)?.getStatus().synced === true);
    server.members.set('anna', 'viewer');
    server.members.set('ben', 'viewer');
    const ben = await guestOf(server, c.key, { member: 'ben' });
    await until(() => paragraphs(ben.doc).length === 1);

    // Ben wird entfernt, der Schlüssel wird erneuert: neuer Schlüssel, neue Version, Raum leer.
    server.members.delete('ben');
    const newKey = generateSecret();
    server.rotate(null);
    v.registry.set(c.shareId, { ...entry(c, n.id, { access: 'link_read' }), key: newKey, keyVersion: 2 });
    await until(() => v.relay.sessions().get(c.shareId)?.getStatus().synced === true && server.rows() > 0);

    await v.edit(n.id, doc('Vorher', 'Nach dem Entfernen'));
    const anna = await guestOf(server, newKey, { member: 'anna' });
    await until(() => paragraphs(anna.doc).length === 2);
    expect(paragraphs(anna.doc)).toEqual(['Vorher', 'Nach dem Entfernen']);

    // Ben: kein Zugang mehr; mit seinem alten Schlüssel könnte er auch nichts entschlüsseln.
    const benAgain = await guestOf(server, c.key, { member: 'ben' });
    await until(() => benAgain.getStatus().conn === 'denied');
    const stolen = await guestOf(server, c.key, { member: 'anna' });
    await until(() => stolen.getStatus().conn === 'bad-key');
    expect(paragraphs(stolen.doc)).toEqual([]);
    // Der alte Link (Version 1) liefert 410 „widerrufen“; der neue (Version 2) geht.
    const oldLink = await guestOf(server, c.key, { keyVersion: 1 });
    await until(() => oldLink.getStatus().conn === 'revoked');
    const newLink = await guestOf(server, newKey, { keyVersion: 2 });
    await until(() => paragraphs(newLink.doc).length === 2);
  });

  it('Zugriff per Link: Lesen, Bearbeiten und „nur Eingeladene“', async () => {
    const e = newShareCredentials('edit');
    const server = new FakeShareServer(e.writeSecret!, 'link_edit');
    const v = await vault(new Map([[e.shareId, server]]));
    const n = await v.add({ title: 'Zugriff', content: doc('A') });
    v.registry.set(e.shareId, entry(e, n.id));
    await until(() => v.relay.sessions().get(e.shareId)?.getStatus().synced === true);
    const editor = await guestOf(server, e.key, { writeSecret: e.writeSecret });
    await until(() => editor.getStatus().synced);
    expect(editor.getStatus().role).toBe('editor');
    const viewer = await guestOf(server, e.key);
    await until(() => viewer.getStatus().synced);
    expect(viewer.getStatus().role).toBe('viewer');
    const bad = await guestOf(server, e.key, { writeSecret: 'x'.repeat(43) });
    await until(() => bad.getStatus().conn === 'denied');
    server.access = 'invited';
    const nobody = await guestOf(server, e.key);
    await until(() => nobody.getStatus().conn === 'invite-only');
  });
});

describe('Links und Schlüssel', () => {
  it('Link trägt Schlüssel und Version nur nach dem #; „nur Eingeladene“ hat gar keinen Schlüssel', () => {
    const c = newShareCredentials('edit');
    const url = buildShareUrl({ shareId: c.shareId, key: c.key, writeSecret: c.writeSecret, keyVersion: 3 }, 'https://notes.maltee.dev');
    const u = new URL(url);
    expect(u.pathname + u.search).toBe(`/s/${c.shareId}`);
    expect(parseShareFragment(u.hash)).toEqual({ key: c.key, writeSecret: c.writeSecret, keyVersion: 3 });
    expect(parseShareFragment(new URL(buildShareUrl({ shareId: c.shareId, key: c.key }, 'https://x.de')).hash)).toEqual({ key: c.key });
    expect(buildInvitedUrl(c.shareId, 'https://notes.maltee.dev')).toBe(`https://notes.maltee.dev/s/${c.shareId}`);
    expect(parseShareFragment('#k=' + c.key + '&v=0')).toEqual({ key: c.key });
  });

  it('Titel für die Liste „Mit mir geteilt“ ist mit dem Freigabe-Schlüssel verschlüsselt', async () => {
    const key = generateSecret();
    const enc = await encryptShareTitle(key, 'Klausur Bio');
    expect(enc).not.toContain('Klausur');
    expect(await decryptShareTitle(key, enc)).toBe('Klausur Bio');
    expect(await decryptShareTitle(generateSecret(), enc)).toBeNull();
    expect(fromBase64Url(toBase64Url(new Uint8Array([1, 2, 3])))).toEqual(new Uint8Array([1, 2, 3]));
    expect(await hashWriteSecret('abc')).toHaveLength(64);
  });
});
