import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Schema } from '@tiptap/pm/model';
import type { Note } from '@/storage/types';
import { FakeServer } from '../../server/test/fakeServer';
import { FakeShareServer } from '../../server/test/fakeShare';
import { KeyRing, generateSecret } from './crypto';
import { SyncDb } from './db';
import { FIELD, SyncEngine } from './engine';
import { ShareSession, newShareCredentials, shareKeyRing, type ShareEntry } from './share';
import { ShareRelay } from './shareRelay';
import { engineSource } from './noteSource';
import { indexRegistry } from './shareRegistry';

const addShareEntry = (index: Y.Doc, id: string, e: ShareEntry) => indexRegistry(index).set(id, e);
const listShares = (index: Y.Doc) => indexRegistry(index).list();
const removeShareEntry = (index: Y.Doc, id: string) => indexRegistry(index).remove(id);

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', toDOM: () => ['p', 0] }, text: {} } });
const note = (id: string, title = id): Note => ({ id, title, content: '', folder: null, parentId: null, tags: [], starred: false, createdAt: 1, updatedAt: 2 });

async function until(cond: () => boolean | Promise<boolean>, ms = 4000) {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error('Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((f) => f()));
let n = 0;

/** Ein Mitglieder-Gerät: Sync-Engine am Bereich + Vermittlung zu den Freigaben. */
async function device(space: FakeServer, ring: KeyRing, shares: Map<string, FakeShareServer>, o: { relay?: boolean } = {}) {
  const net = space.client();
  const engine = new SyncEngine({
    keys: ring,
    db: await SyncDb.open(`relay-${n++}`),
    transport: net.transport,
    applier: { metaChanged: () => undefined, contentChanged: () => undefined },
    schema: () => schema,
    backoff: [10],
  });
  await engine.start();
  const relay = new ShareRelay({
    source: engineSource(engine),
    registry: indexRegistry(engine.index),
    canRelay: () => true,
    backoff: [10],
    transport: (id) => shares.get(id)!.client({ relay: true }),
  });
  if (o.relay !== false) relay.start();
  closers.push(() => {
    relay.stop();
    engine.stop();
  });
  return { engine, net, relay };
}

const paragraphs = (d: Y.Doc) => d.getXmlFragment(FIELD).toArray().map((p) => (p as Y.XmlElement).toString().replace(/<[^>]+>/g, ''));
const type = (d: Y.Doc, text: string) => {
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [new Y.XmlText(text)]);
  d.getXmlFragment(FIELD).push([p]);
};
async function typeInNote(d: Awaited<ReturnType<typeof device>>, id: string, text: string) {
  const open = await d.engine.openNote(id);
  type(open.doc, text);
  open.release();
}
async function noteText(d: Awaited<ReturnType<typeof device>>, id: string) {
  const open = await d.engine.openNote(id);
  const t = paragraphs(open.doc);
  open.release();
  return t;
}
function visitor(server: FakeShareServer, creds: { key: string; writeSecret?: string }) {
  return shareKeyRing(creds.key).then((keys) => {
    const s = new ShareSession({ keys, transport: server.client({ writeSecret: creds.writeSecret }), backoff: [10] });
    closers.push(() => s.stop());
    s.start();
    return s;
  });
}

async function setup(role: 'read' | 'edit') {
  const space = new FakeServer();
  const ring = await KeyRing.fromSecrets({ 1: generateSecret() });
  const c = newShareCredentials(role);
  const server = new FakeShareServer(c.writeSecret ?? null);
  const shares = new Map([[c.shareId, server]]);
  const entry: ShareEntry = { noteId: 'n1', key: c.key, role, createdAt: 1, ...(c.writeSecret ? { writeSecret: c.writeSecret } : {}) };
  return { space, ring, c, server, shares, entry };
}

describe('Vermittlung Bereich ↔ Freigabe', () => {
  it('Änderung im Bereich kommt beim Besucher an, Änderung des Bearbeiters im Bereich', async () => {
    const { space, ring, c, server, shares, entry } = await setup('edit');
    const a = await device(space, ring, shares);
    await a.engine.seedNotes([note('n1', 'Erste Notiz')], false);
    await typeInNote(a, 'n1', 'Start');
    addShareEntry(a.engine.index, c.shareId, entry);
    await until(() => a.relay.sessions().get(c.shareId)?.getStatus().synced === true);

    const guest = await visitor(server, c);
    await until(() => guest.getStatus().synced);
    await until(() => paragraphs(guest.doc).length === 1);
    expect(paragraphs(guest.doc)).toEqual(['Start']);
    expect(guest.title).toBe('Erste Notiz');

    // Bereich → Freigabe
    await typeInNote(a, 'n1', 'Aus dem Bereich');
    await until(() => paragraphs(guest.doc).length === 2);
    expect(paragraphs(guest.doc)).toEqual(['Start', 'Aus dem Bereich']);

    // Freigabe → Bereich
    expect(guest.getStatus().role).toBe('editor');
    type(guest.doc, 'Vom Gast');
    await until(async () => (await noteText(a, 'n1')).length === 3);
    expect(await noteText(a, 'n1')).toEqual(['Start', 'Aus dem Bereich', 'Vom Gast']);
  });

  it('zwei vermittelnde Geräte: nichts doppelt, beide Richtungen', async () => {
    const { space, ring, c, server, shares, entry } = await setup('edit');
    const a = await device(space, ring, shares);
    const b = await device(space, ring, shares);
    await a.engine.seedNotes([note('n1')], false);
    await until(() => b.engine.hasNote('n1'));
    addShareEntry(a.engine.index, c.shareId, entry);
    // Der Eintrag erreicht auch Gerät B über den Index des Bereichs.
    await until(() => listShares(b.engine.index).length === 1);
    await until(() => [a, b].every((d) => d.relay.sessions().get(c.shareId)?.getStatus().synced === true));

    await typeInNote(a, 'n1', 'A schreibt');
    await typeInNote(b, 'n1', 'B schreibt');
    const guest = await visitor(server, c);
    await until(() => paragraphs(guest.doc).length === 2);
    type(guest.doc, 'Gast schreibt');
    await until(async () => (await noteText(a, 'n1')).length === 3 && (await noteText(b, 'n1')).length === 3);
    // Ruhe abwarten: Duplikate würden spätestens jetzt auftauchen.
    await new Promise((r) => setTimeout(r, 150));
    const expected = (await noteText(a, 'n1')).slice().sort();
    expect(expected).toEqual(['A schreibt', 'B schreibt', 'Gast schreibt']);
    expect((await noteText(b, 'n1')).slice().sort()).toEqual(expected);
    expect(paragraphs(guest.doc).slice().sort()).toEqual(expected);
  });

  it('Lese-Link: der Gast kann nichts in den Bereich schreiben', async () => {
    const { space, ring, c, server, shares, entry } = await setup('read');
    const a = await device(space, ring, shares);
    await a.engine.seedNotes([note('n1')], false);
    await typeInNote(a, 'n1', 'Original');
    addShareEntry(a.engine.index, c.shareId, entry);
    const guest = await visitor(server, c);
    await until(() => paragraphs(guest.doc).length === 1);
    expect(guest.getStatus().role).toBe('viewer');
    type(guest.doc, 'Versuch');
    await new Promise((r) => setTimeout(r, 150));
    expect(await noteText(a, 'n1')).toEqual(['Original']);
  });

  it('ohne Mitglieder-Gerät online: Bearbeiter-Änderungen bleiben im Raum und kommen später im Bereich an', async () => {
    const { space, ring, c, server, shares, entry } = await setup('edit');
    const a = await device(space, ring, shares);
    await a.engine.seedNotes([note('n1')], false);
    await typeInNote(a, 'n1', 'Vorher');
    addShareEntry(a.engine.index, c.shareId, entry);
    await until(() => a.relay.sessions().get(c.shareId)?.getStatus().synced === true);
    const guest = await visitor(server, c);
    await until(() => paragraphs(guest.doc).length === 1);

    // Das Gerät geht offline (Relay und Sync aus).
    a.relay.stop();
    space.setOnline(a.net, false);
    type(guest.doc, 'Während du weg warst');
    await until(() => guest.getStatus().pending === 0);
    expect(server.rows()).toBeGreaterThan(1);

    // Gerät kommt zurück (neues Gerät mit demselben Bereichszustand).
    space.setOnline(a.net, true);
    const relay2 = new ShareRelay({ source: engineSource(a.engine), registry: indexRegistry(a.engine.index), canRelay: () => true, backoff: [10], transport: (id) => shares.get(id)!.client({ relay: true }) });
    closers.push(() => relay2.stop());
    relay2.start();
    await until(async () => (await noteText(a, 'n1')).includes('Während du weg warst'), 5000);
    expect(await noteText(a, 'n1')).toEqual(['Vorher', 'Während du weg warst']);
  });

  it('auch ein ganz neues Mitglieder-Gerät holt die Änderungen aus der Freigabe nach', async () => {
    const { space, ring, c, server, shares, entry } = await setup('edit');
    const a = await device(space, ring, shares);
    await a.engine.seedNotes([note('n1')], false);
    addShareEntry(a.engine.index, c.shareId, entry);
    await until(() => a.relay.sessions().get(c.shareId)?.getStatus().synced === true);
    a.relay.stop();
    const guest = await visitor(server, c);
    await until(() => guest.getStatus().synced);
    type(guest.doc, 'Nachts geschrieben');
    await until(() => guest.getStatus().pending === 0);

    const b = await device(space, ring, shares);
    await until(() => b.engine.hasNote('n1') && listShares(b.engine.index).length === 1);
    await until(async () => (await noteText(b, 'n1')).includes('Nachts geschrieben'));
    await until(async () => (await noteText(a, 'n1')).includes('Nachts geschrieben'));
    expect(await noteText(a, 'n1')).toEqual(['Nachts geschrieben']);
  });

  it('Widerruf: Eintrag weg, Vermittlung endet, der Link ist tot', async () => {
    const { space, ring, c, server, shares, entry } = await setup('read');
    const a = await device(space, ring, shares);
    await a.engine.seedNotes([note('n1')], false);
    addShareEntry(a.engine.index, c.shareId, entry);
    await until(() => a.relay.sessions().size === 1);
    const guest = await visitor(server, c);
    await until(() => guest.getStatus().synced);

    server.revoke();
    removeShareEntry(a.engine.index, c.shareId);
    await until(() => a.relay.sessions().size === 0);
    await until(() => guest.getStatus().conn === 'revoked');
    expect(listShares(a.engine.index)).toEqual([]);
  });

  it('fehlt dem Gerät das Schreibrecht, vermittelt es nicht', async () => {
    const { space, ring, c, shares, entry } = await setup('read');
    const net = space.client();
    const engine = new SyncEngine({ keys: ring, db: await SyncDb.open(`relay-${n++}`), transport: net.transport, applier: { metaChanged: () => undefined, contentChanged: () => undefined }, schema: () => schema, backoff: [10] });
    await engine.start();
    await engine.seedNotes([note('n1')], false);
    addShareEntry(engine.index, c.shareId, entry);
    const relay = new ShareRelay({ source: engineSource(engine), registry: indexRegistry(engine.index), canRelay: () => false, backoff: [10], transport: (id) => shares.get(id)!.client({ relay: true }) });
    closers.push(() => (relay.stop(), engine.stop()));
    relay.start();
    await new Promise((r) => setTimeout(r, 200));
    expect(relay.sessions().size).toBe(0);
  });
});
