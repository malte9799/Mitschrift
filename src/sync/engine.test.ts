import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { Schema } from '@tiptap/pm/model';
import type { Note } from '@/storage/types';
import { FakeServer } from '../../server/test/fakeServer';
import { KeyRing, docIdFor, encrypt, generateSecret, pack } from './crypto';
import { SyncDb } from './db';
import { FIELD, SyncEngine, buildSeedUpdate, contentToDocJson, seedClientId } from './engine';
import { syncBadge } from './badge';
import { HttpStatusError, type Transport } from './transport';

// Diese Tests laufen über echte Verbindungen mit kurzen Wartezeiten; unter Last (voller Lauf, CI) reichen die
// Standard-5-s von vitest nicht. `until` gibt nach 15 s auf, der Test erst danach.
vi.setConfig({ testTimeout: 30_000 });

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*', toDOM: () => ['p', 0] },
    text: {},
  },
});

const doc = (...lines: string[]) => JSON.stringify({ type: 'doc', content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const note = (id: string, content: string, title = id): Note => ({
  id,
  title,
  content,
  folder: null,
  parentId: null,
  tags: [],
  starred: false,
  createdAt: 1,
  updatedAt: 2,
});
const texts = (json: string) => (json ? (JSON.parse(json).content as { content?: { text: string }[] }[]).map((p) => p.content?.[0]?.text ?? '') : []);

const newRing = (secrets: Record<number, string> = { 1: generateSecret() }) => KeyRing.fromSecrets(secrets);

const engines: SyncEngine[] = [];
let n = 0;
async function client(server: FakeServer, keys: KeyRing, local: Note[] = [], gate?: Promise<void>, extra: { dbName?: string; stuckBackoff?: number[]; wrap?: (t: Transport) => Transport } = {}) {
  const net = server.client();
  const metaIds: string[] = [];
  const dbName = extra.dbName ?? `test-${n++}`;
  const db = await SyncDb.open(dbName);
  const engine = new SyncEngine({
    keys,
    db,
    transport: extra.wrap ? extra.wrap(net.transport) : net.transport,
    applier: { metaChanged: (ids) => void metaIds.push(...ids), contentChanged: () => undefined },
    schema: () => schema,
    listNotes: async () => {
      await gate; // hält das Seeding an, bis der Test es freigibt
      return local;
    },
    backoff: [10],
    stuckBackoff: extra.stuckBackoff ?? [20],
  });
  engines.push(engine);
  await engine.start();
  return { engine, net, metaIds, db, dbName };
}

async function until(cond: () => boolean | Promise<boolean>, ms = 15000) {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error('Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const online = (c: Awaited<ReturnType<typeof client>>) => c.engine.getStatus().conn === 'online';
const drained = (c: Awaited<ReturnType<typeof client>>) => c.engine.getStatus().pending === 0;
/** Erstabgleich fertig: online, Seeding abgeschlossen (`seeded`) und alles gesendet. `online && drained` allein ist schon vor dem Seeding wahr (leere Warteschlange). */
const settled = async (c: Awaited<ReturnType<typeof client>>) => online(c) && (await c.db.getMeta('seeded')) === true && drained(c);

async function editText(c: Awaited<ReturnType<typeof client>>, id: string, text: string) {
  const open = await c.engine.openNote(id);
  const frag = open.doc.getXmlFragment(FIELD);
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [new Y.XmlText(text)]);
  frag.push([p]);
  open.release();
}

afterEach(() => {
  engines.splice(0).forEach((e) => e.stop());
});

describe('Deterministisches Seeding', () => {
  const seed = (id: string, content: string) => buildSeedUpdate(schema, id, contentToDocJson(content));
  const merged = (...updates: Uint8Array[]) => {
    const d = new Y.Doc();
    for (const u of updates) Y.applyUpdate(d, u);
    return texts(JSON.stringify(yXmlFragmentToProsemirrorJSON(d.getXmlFragment(FIELD))));
  };

  it('zwei unabhängige Seeds derselben Notiz ergeben in jeder Reihenfolge nur eine Kopie', async () => {
    const a = await seed('n1', doc('Hallo'));
    const b = await seed('n1', doc('Hallo'));
    expect(merged(a, b)).toEqual(['Hallo']);
    expect(merged(b, a)).toEqual(['Hallo']);
  });

  it('auch wenn ein Gerät schon weiterbearbeitet hat', async () => {
    const a = await seed('n1', doc('Hallo'));
    const live = new Y.Doc();
    Y.applyUpdate(live, a);
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('Mehr')]);
    live.getXmlFragment(FIELD).push([p]);
    const edited = Y.encodeStateAsUpdate(live);
    const b = await seed('n1', doc('Hallo'));
    expect(merged(edited, b)).toEqual(['Hallo', 'Mehr']);
    expect(merged(b, edited)).toEqual(['Hallo', 'Mehr']);
  });

  it('verschiedener Inhalt oder andere Notiz ergibt andere clientIDs', async () => {
    const j = (c: string) => contentToDocJson(c)!;
    const id = await seedClientId('n1', j(doc('Hallo')));
    expect(id).toBe(await seedClientId('n1', j(doc('Hallo'))));
    expect(id).not.toBe(await seedClientId('n1', j(doc('Welt'))));
    expect(id).not.toBe(await seedClientId('n2', j(doc('Hallo'))));
    expect(id).toBeGreaterThan(0);
  });

  it('gleicher Text, verschiedene Randnotizen: gleiche Text-clientID, Text nur einmal, beide Randnotizen da', async () => {
    const sn = (id: string) => ({ id, pos: 0, dy: 0, side: 'right', style: 'card', color: 'yellow', title: '', body: id, tags: [] });
    const withNotes = (...ids: string[]) => JSON.stringify({ ...JSON.parse(doc('Hallo')), sideNotes: ids.map(sn) });
    const j = (c: string) => contentToDocJson(c)!;
    expect(await seedClientId('n1', j(withNotes('x')))).toBe(await seedClientId('n1', j(withNotes('y'))));
    const a = await seed('n1', withNotes('x'));
    const b = await seed('n1', withNotes('y'));
    expect(merged(a, b)).toEqual(['Hallo']);
    const d = new Y.Doc();
    Y.applyUpdate(d, a);
    Y.applyUpdate(d, b);
    expect([...d.getMap('sideNotes').keys()].sort()).toEqual(['x', 'y']);
  });

  it('erneutes Einspielen auf demselben Gerät ändert nichts', async () => {
    const a = await seed('n1', doc('Hallo'));
    expect(merged(a, a)).toEqual(['Hallo']);
  });
});

describe('addMissingSideNotes', () => {
  const content = JSON.stringify({ ...JSON.parse(doc('Hallo')), sideNotes: [{ id: 's1', pos: 0, dy: 0, side: 'right', style: 'card', color: 'yellow', title: '', body: 'x', tags: [] }] });

  it('schreibt nichts in ein beschädigtes (tainted) Dokument', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const c = await client(server, keys, [note('n1', doc('Hallo'))]);
    await until(() => c.engine.hasNote('n1') && drained(c));
    const e = c.engine as unknown as { tainted: Set<string>; docId(k: string): Promise<string> };
    e.tainted.add(await e.docId('n:n1'));
    await c.engine.addMissingSideNotes('n1', content);
    expect(await c.engine.readContent('n1')).not.toContain('sideNotes');
    e.tainted.clear();
    await c.engine.addMissingSideNotes('n1', content);
    expect(await c.engine.readContent('n1')).toContain('"s1"');
  });
});

describe('Sync-Engine', () => {
  it('Zwei Geräte seeden dieselbe Notiz, bevor sie voneinander wissen: kein doppelter Inhalt', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const a = await client(server, keys, [note('n1', doc('Hallo'))], gate);
    const b = await client(server, keys, [note('n1', doc('Hallo'))], gate);
    // Beide sind verbunden und haben einen leeren Index gesehen; erst jetzt dürfen beide seeden.
    await until(() => online(a) && online(b));
    release();
    await until(() => drained(a) && drained(b) && a.engine.hasNote('n1') && b.engine.hasNote('n1'));
    // Kurz warten, bis die Seeds des jeweils anderen Geräts angekommen und zusammengeführt sind.
    await new Promise((r) => setTimeout(r, 150));
    expect(texts(await a.engine.readContent('n1'))).toEqual(['Hallo']);
    expect(texts(await b.engine.readContent('n1'))).toEqual(['Hallo']);
  });

  it('Sync trennen: nach stop() lässt sich die lokale Sync-Datenbank löschen (blockiert nicht)', async () => {
    const server = new FakeServer();
    const a = await client(server, await newRing(), [note('n1', doc('Eins'))]);
    await until(() => online(a) && drained(a));
    a.engine.stop();
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Löschen blockiert')), 1000));
    await Promise.race([SyncDb.destroy(a.dbName), timeout]);
  });

  it('Seeding: leere Textknoten werden bereinigt, eine kaputte Notiz hält die übrigen nicht auf', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const empty = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }, { type: 'text', text: 'Rest' }] }] });
    const broken = JSON.stringify({ type: 'doc', content: [{ type: 'gibtsnicht' }] });
    const a = await client(server, keys, [note('leer', empty), note('kaputt', broken), note('gut', doc('Gut'))]);
    await until(() => online(a) && drained(a));
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.hasNote('gut') && b.engine.hasNote('leer') && b.engine.hasNote('kaputt'));
    await until(async () => texts(await b.engine.readContent('gut')).join() === 'Gut');
    await until(async () => texts(await b.engine.readContent('leer')).join() === 'Rest');
  });

  it('Gerät B bekommt Notizen und Inhalt von Gerät A (Seeding + Catch-up)', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Hallo'), 'Titel 1')]);
    await until(() => online(a) && drained(a));
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.hasNote('n1'));
    expect(b.metaIds).toContain('n1');
    expect(b.engine.getMeta('n1')?.title).toBe('Titel 1');
    expect(texts(await b.engine.readContent('n1'))).toEqual(['Hallo']);
  });

  it('Live-Änderungen laufen per WebSocket zum anderen Gerät', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Eins'))]);
    await until(() => online(a) && drained(a));
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.hasNote('n1'));
    await editText(a, 'n1', 'Zwei');
    await until(async () => texts(await b.engine.readContent('n1')).join() === 'Eins,Zwei');
    a.engine.setMeta('n1', { title: 'Neu' });
    await until(() => b.engine.getMeta('n1')?.title === 'Neu');
  });

  it('Offline-Änderungen landen in der Warteschlange und gehen beim Wiederverbinden raus; Catch-up ab seq', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Start'))]);
    await until(() => online(a) && drained(a));
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.hasNote('n1') && b.engine.position > 0);
    const before = b.engine.position;

    server.setOnline(b.net, false);
    await until(() => b.engine.getStatus().conn === 'offline');
    await editText(b, 'n1', 'offline von B');
    await until(() => b.engine.getStatus().pending > 0);
    await editText(a, 'n1', 'online von A'); // passiert, während B weg ist

    server.sinceLog.length = 0;
    server.setOnline(b.net, true);
    await until(() => online(b) && drained(b));
    expect(server.sinceLog[0]).toBe(before); // holt nur, was seit der letzten Position neu ist

    const want = ['Start', 'offline von B', 'online von A'].sort().join();
    await until(async () => texts(await a.engine.readContent('n1')).sort().join() === want);
    await until(async () => texts(await b.engine.readContent('n1')).sort().join() === want);
  });

  it('Pausierter Bereich (Abo des Besitzers abgelaufen): Änderungen bleiben in der Warteschlange, Lesen geht, danach läuft es weiter', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Start'))]);
    await until(() => online(a) && drained(a));
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.hasNote('n1'));

    server.paused = true;
    await editText(b, 'n1', 'während der Pause');
    await until(() => b.engine.getStatus().paused === true);
    expect(b.engine.getStatus().pending).toBeGreaterThan(0);
    expect(texts(await a.engine.readContent('n1'))).toEqual(['Start']);

    // Wieder verbinden, solange pausiert: sofort wieder „pausiert“, nichts geht raus.
    server.setOnline(b.net, false);
    server.setOnline(b.net, true); // 'offline' ist nur ~10 ms sichtbar (Abfrage kann es verpassen): auf den zweiten Abruf warten
    await until(() => online(b) && b.engine.getStatus().paused === true);
    expect(b.engine.getStatus().pending).toBeGreaterThan(0);

    // Abo wieder da: nach dem nächsten Verbinden gehen die Änderungen raus.
    server.paused = false;
    server.setOnline(b.net, false);
    server.setOnline(b.net, true); // 'offline' ist nur ~10 ms sichtbar (Abfrage kann es verpassen): auf den zweiten Abruf warten
    await until(() => online(b) && drained(b));
    expect(b.engine.getStatus().paused).toBe(false);
    await until(async () => texts(await a.engine.readContent('n1')).sort().join() === ['Start', 'während der Pause'].sort().join());
  });

  it('Beitretendes Gerät dupliziert vorhandene Notizen nie, lädt aber eigene neue hoch', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Hallo'))]);
    await until(() => online(a) && drained(a));
    // B kennt n1 schon lokal (z. B. früher geteilt) und hat zusätzlich n2.
    const b = await client(server, keys, [note('n1', doc('Hallo')), note('n2', doc('Nur B'))]);
    await until(() => online(b) && drained(b) && b.engine.hasNote('n2'));
    expect(texts(await b.engine.readContent('n1'))).toEqual(['Hallo']);
    await until(() => a.engine.hasNote('n2'));
    expect(texts(await a.engine.readContent('n1'))).toEqual(['Hallo']);
    expect(texts(await a.engine.readContent('n2'))).toEqual(['Nur B']);
  });

  it('Falscher Schlüssel: Updates werden ignoriert', async () => {
    const server = new FakeServer();
    const a = await client(server, await newRing(), [note('n1', doc('Geheim'))]);
    await until(() => online(a) && drained(a));
    const c = await client(server, await newRing());
    // Erst warten, bis die fremden Updates angekommen (und ignoriert) sind; „online“ allein sagt darüber noch nichts.
    await until(() => online(c) && c.engine.position > 0);
    expect(c.engine.hasNote('n1')).toBe(false);
  });

  it('Verdichten: Server behält je Dokument eine Zeile, neues Gerät sieht denselben Inhalt', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Eins'))]);
    await until(() => settled(a));
    await editText(a, 'n1', 'Zwei');
    await editText(a, 'n1', 'Drei');
    const rows = () => server.store.list(0, 500).updates;
    await until(() => rows().length >= 4 && drained(a));
    // Warten, bis nichts mehr nachkommt (Metadaten-Updates laufen leicht verzögert hinterher).
    let stable = -1;
    for (let i = 0; i < 50 && stable !== rows().length; i++) {
      stable = rows().length;
      await new Promise((r) => setTimeout(r, 30));
    }
    const docIds = (r: { docId: string }[]) => r.length;
    const before = docIds(rows());
    await a.engine.compact('n:n1');
    expect(docIds(rows())).toBeLessThan(before);
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.hasNote('n1'));
    await until(async () => texts(await b.engine.readContent('n1')).join() === 'Eins,Zwei,Drei');
  });

  it('Server sieht keine Klartext-IDs oder -Inhalte', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('meine-notiz-id', doc('Streng geheimer Text'), 'Geheimer Titel')]);
    await until(() => online(a) && drained(a));
    const dump = JSON.stringify(server.store.list(0, 500).updates.map((u) => [u.docId, [...u.data]])) + server.store.list(0, 500).updates.map((u) => new TextDecoder('latin1').decode(u.data)).join('');
    for (const secret of ['meine-notiz-id', 'Streng geheimer Text', 'Geheimer Titel']) expect(dump).not.toContain(secret);
  });

  it('bei 401/403 meldet der Status „abgelehnt“ und es wird nicht endlos wiederholt; retry() verbindet neu', async () => {
    const keys = await newRing();
    let status = 401;
    let attempts = 0;
    const transport: Transport = {
      async fetchUpdates() {
        return { updates: [], more: false };
      },
      async compact() {},
      connect(h) {
        attempts++;
        if (status) setTimeout(() => h.onDenied(status), 0);
        else setTimeout(() => h.onOpen(), 0);
        return { send() {}, close: () => setTimeout(() => h.onClose(), 0) };
      },
    };
    const db = await SyncDb.open(`test-${n++}`);
    const engine = new SyncEngine({ keys, db, transport, applier: { metaChanged: () => undefined, contentChanged: () => undefined }, schema: () => schema, listNotes: async () => [], backoff: [10] });
    engines.push(engine);
    await engine.start();
    await until(() => engine.getStatus().conn === 'denied');
    expect(engine.getStatus().denied).toBe(401);
    await new Promise((r) => setTimeout(r, 120));
    expect(attempts).toBe(1);
    expect(engine.getStatus().conn).toBe('denied');
    status = 0;
    engine.retry();
    await until(() => engine.getStatus().conn === 'online');
    expect(engine.getStatus().denied).toBeUndefined();
  });

  it('403 beim Abgleich (fetchUpdates) führt ebenfalls zu „abgelehnt“', async () => {
    const keys = await newRing();
    const transport: Transport = {
      async fetchUpdates() {
        throw new HttpStatusError(403);
      },
      async compact() {},
      connect(h) {
        setTimeout(() => h.onOpen(), 0);
        return { send() {}, close: () => setTimeout(() => h.onClose(), 0) };
      },
    };
    const db = await SyncDb.open(`test-${n++}`);
    const engine = new SyncEngine({ keys, db, transport, applier: { metaChanged: () => undefined, contentChanged: () => undefined }, schema: () => schema, listNotes: async () => [], backoff: [10] });
    engines.push(engine);
    await engine.start();
    await until(() => engine.getStatus().conn === 'denied');
    expect(engine.getStatus().denied).toBe(403);
  });
  it('Rotation: Mitglieder lesen Altes und Neues, ein entferntes Mitglied nichts nach der Rotation', async () => {
    const server = new FakeServer();
    const v1 = generateSecret();
    const v2 = generateSecret();
    const a = await client(server, await newRing({ 1: v1 }), [note('n1', doc('Vorher'), 'Alt')]);
    await until(() => online(a) && drained(a));
    const b = await client(server, await newRing({ 1: v1 }));
    const c = await client(server, await newRing({ 1: v1 }));
    await until(() => online(b) && online(c) && b.engine.hasNote('n1') && c.engine.hasNote('n1'));
    expect(c.engine.getMeta('n1')?.title).toBe('Alt');

    // Rotation: A und B bekommen Version 2, C (entfernt) nicht.
    await a.engine['o'].keys.add(2, v2);
    a.engine['o'].keys.current = 2;
    await b.engine['o'].keys.add(2, v2);
    b.engine['o'].keys.current = 2;

    a.engine.setMeta('n1', { title: 'Neu' });
    await until(() => drained(a));
    await until(() => b.engine.getMeta('n1')?.title === 'Neu');
    await new Promise((r) => setTimeout(r, 150));
    expect(c.engine.getMeta('n1')?.title).toBe('Alt');

    // Neues Gerät mit allen Versionen liest Altes (Version 1) und Neues (Version 2) vom Server.
    const d = await client(server, await newRing({ 1: v1, 2: v2 }));
    await until(() => online(d) && d.engine.getMeta('n1')?.title === 'Neu');
    expect(texts(await d.engine.readContent('n1'))).toEqual(['Vorher']);
  });

  it('fehlende Schlüssel-Version: einmal beim Server nachfragen, danach lesbar', async () => {
    const server = new FakeServer();
    const v1 = generateSecret();
    const v2 = generateSecret();
    const a = await client(server, await newRing({ 1: v1, 2: v2 }), [note('n1', doc('Text'), 'Eins')]);
    a.engine['o'].keys.current = 2;
    await until(() => online(a) && drained(a));
    const ringB = await newRing({ 1: v1 });
    let asked = 0;
    ringB.refresh = async () => {
      asked++;
      await ringB.add(2, v2);
    };
    const b = await client(server, ringB);
    await until(() => online(b) && b.engine.hasNote('n1'));
    expect(asked).toBeGreaterThan(0);
    expect(b.engine.getMeta('n1')?.title).toBe('Eins');
  });

  it('fehlender Schlüssel: lastSeq bleibt davor stehen, es wird nicht verdichtet, später wird nachgeholt', async () => {
    const server = new FakeServer();
    const v1 = generateSecret();
    const v2 = generateSecret();
    const ringA = await newRing({ 1: v1, 2: v2 });
    ringA.current = 1;
    const a = await client(server, ringA, [note('n1', doc('Text'), 'Eins')]);
    await until(() => settled(a));
    ringA.current = 2;
    a.engine.setMeta('n1', { title: 'Zwei' });
    const rows = () => server.store.list(0, 500).updates.length;
    const seqBefore = server.store.maxSeq();
    await until(() => drained(a) && server.store.maxSeq() > seqBefore);
    const maxSeq = server.store.maxSeq();
    const ringB = await newRing({ 1: v1 });
    let allow = false;
    let asked = 0;
    ringB.refresh = async () => {
      asked++;
      if (allow) await ringB.add(2, v2);
    };
    // Sehr langer Abstand: Wiederholungen löst der Test selbst aus (sonst gibt die Engine nach 5 schnellen Versuchen auf).
    const b = await client(server, ringB, [], undefined, { stuckBackoff: [1e9] });
    // Erst warten, bis die Engine wirklich festhängt: Die Schlüsselabfrage (`asked`) läuft schon vorher,
    // und `retryStuck()` tut nichts, solange `stuck` noch nicht gesetzt ist.
    await until(() => online(b) && asked > 0 && b.engine['stuck'] === true);
    expect(b.engine.position).toBeLessThan(maxSeq);
    const before = rows();
    await b.engine.compact('index');
    expect(rows()).toBe(before); // nichts verdichtet
    // Die erzwungene Schlüsselabfrage ist auf alle 2 s gedrosselt: Uhr (nur Date) vorstellen statt echt zu warten.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      vi.setSystemTime(Date.now() + 2500);
      allow = true;
      await b.engine['retryStuck']();
    } finally {
      vi.useRealTimers();
    }
    // Außerhalb der Fake-Uhr: Dort steht `Date.now()` still, und das Zeitlimit von `until` würde nie greifen.
    await until(() => b.engine.getMeta('n1')?.title === 'Zwei');
    expect(b.engine.position).toBe(maxSeq);
    await b.engine.compact('index');
    expect(rows()).toBeLessThan(before);
  });

  it('beschädigtes Update (Schlüssel da, Tag falsch): übersprungen, lastSeq läuft weiter, Dokument wird nie verdichtet', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Text'), 'Eins')]);
    await until(() => online(a) && drained(a));
    const bad = await encrypt(keys, pack('index', new Uint8Array([1, 2, 3])));
    bad[bad.length - 1] ^= 0xff;
    const seq = server.store.append(await docIdFor(keys, 'index'), bad);
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.position >= seq);
    expect(b.engine.hasNote('n1')).toBe(true);
    const before = server.store.list(0, 500).updates.length;
    await b.engine.compact('index');
    expect(server.store.list(0, 500).updates.length).toBe(before);
  });

  it('Gift-Update (gültig verschlüsselt, aber kein Yjs): catchUp läuft durch, Dokument wird nie verdichtet', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Text'), 'Eins')]);
    await until(() => online(a) && drained(a));
    const seq = server.store.append(await docIdFor(keys, 'n:n1'), await encrypt(keys, pack('n:n1', new Uint8Array([255, 255, 255, 255, 255, 7, 9]))));
    const b = await client(server, keys);
    await until(() => online(b) && b.engine.position >= seq);
    const before = server.store.list(0, 500).updates.length;
    await b.engine.compact('n:n1');
    expect(server.store.list(0, 500).updates.length).toBe(before);
    expect(b.engine.getMeta('n1')?.title).toBe('Eins');
  });
});

describe('Fehlender Schlüssel (Regressionen)', () => {
  /** Server mit Update, das nur mit Schlüssel-Version 2 lesbar ist; B kennt nur Version 1. */
  async function stuckSetup() {
    const server = new FakeServer();
    const v1 = generateSecret();
    const v2 = generateSecret();
    const ringA = await newRing({ 1: v1, 2: v2 });
    ringA.current = 1;
    const a = await client(server, ringA, [note('n1', doc('Text'), 'Eins')]);
    await until(() => settled(a));
    ringA.current = 2;
    a.engine.setMeta('n1', { title: 'Zwei' });
    const before = server.store.maxSeq();
    await until(() => drained(a) && server.store.maxSeq() > before);
    return { server, v1, v2, maxSeq: server.store.maxSeq() };
  }
  const rowCount = (server: FakeServer) => server.store.list(0, 500).updates.length;

  it('Verbinden mit fehlendem Schlüssel: online, aber Seeding und Abgleich warten, bis nachgeholt ist', async () => {
    const { server, v1, v2, maxSeq } = await stuckSetup();
    const ringB = await newRing({ 1: v1 });
    let allow = false;
    ringB.refresh = async () => {
      if (allow) await ringB.add(2, v2);
    };
    // Sehr langer Abstand: Wiederholungen löst der Test selbst aus.
    const b = await client(server, ringB, [note('lokal', doc('Nur hier'))], undefined, { stuckBackoff: [1e9] });
    await until(() => online(b) && b.engine.position > 0 && b.engine.position < maxSeq && b.engine['stuck'] === true);
    expect(await b.db.getMeta('seeded')).toBeUndefined(); // nicht gegen unvollständigen Stand geseedet
    expect(b.engine.hasNote('lokal')).toBe(false);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    try {
      vi.setSystemTime(Date.now() + 2500); // Drosselung der Schlüsselabfrage überspringen
      allow = true;
      await b.engine['retryStuck']();
    } finally {
      vi.useRealTimers();
    }
    expect(b.engine.position).toBe(maxSeq);
    await until(async () => (await b.db.getMeta('seeded')) === true && b.engine.hasNote('lokal'));
  });

  it('Dauerhaft fehlender Schlüssel: nach den Wiederholungen übersprungen, Status gesetzt, nie verdichtet, auch nach Neustart', async () => {
    const { server, v1, v2, maxSeq } = await stuckSetup();
    const ringB = await newRing({ 1: v1 });
    let asked = 0;
    ringB.refresh = async () => void asked++; // Version 2 gibt es nie
    const b = await client(server, ringB, [note('lokal', doc('Nur hier'))], undefined, { stuckBackoff: [5] });
    await until(() => b.engine.getStatus().skipped === true && b.engine.position === maxSeq, 3000);
    expect(asked).toBeGreaterThan(1);
    expect(online(b)).toBe(true);
    await until(async () => (await b.db.getMeta('seeded')) === true, 3000); // aufgeschobener Abgleich läuft danach
    await until(() => drained(b));
    expect(syncBadge(b.engine.getStatus(), 'ok').label).toMatch(/nicht entschlüsselt/);
    const rows = rowCount(server);
    await b.engine.compact('index');
    expect(rowCount(server)).toBe(rows);
    expect((await b.db.getMeta<string[]>('tainted'))?.length).toBeGreaterThan(0);
    // Neustart (gleiche lokale Datenbank), diesmal mit allen Schlüsseln: Das Update ist nicht erneut zu holen, verdichtet wird trotzdem nicht.
    b.engine.stop();
    await new Promise((r) => setTimeout(r, 20));
    const b2 = await client(server, await newRing({ 1: v1, 2: v2 }), [], undefined, { dbName: b.dbName });
    await until(() => online(b2) && b2.engine.position >= maxSeq);
    expect(b2.engine.getStatus().skipped).toBe(true);
    await b2.engine.compact('index');
    expect(rowCount(server)).toBe(rows);
  });

  it('Wiederholung gegen neue Verbindung: das Aufräumen der alten überschreibt Zwischenspeicher und Flag der neuen nicht', async () => {
    const { server, v1, maxSeq } = await stuckSetup();
    const ringB = await newRing({ 1: v1 });
    const held: (() => void)[] = [];
    let hold = false;
    const b = await client(server, ringB, [], undefined, {
      stuckBackoff: [1e9],
      wrap: (t) => ({
        ...t,
        fetchUpdates: async (since, limit) => {
          if (hold) await new Promise<void>((r) => held.push(r));
          return t.fetchUpdates(since, limit);
        },
      }),
    });
    await until(() => online(b) && b.engine.position > 0 && b.engine.position < maxSeq && b.engine['stuck'] === true);
    hold = true;
    const retry = b.engine['retryStuck'](); // hängt im Abruf Nr. 1
    await until(() => held.length === 1);
    server.setOnline(b.net, false);
    server.setOnline(b.net, true); // 'offline' ist nur ~10 ms sichtbar (Abfrage kann es verpassen): auf den zweiten Abruf warten
    await until(() => held.length === 2); // neue Verbindung wartet im eigenen Abruf Nr. 2
    held[0]();
    await retry;
    expect(b.engine['catchingUp']).toBe(true);
    hold = false;
    held[1]();
    await until(() => online(b));
    expect(b.engine['catchingUp']).toBe(false);
  });

  it('Verdichten mit 400 (Position dem Server unbekannt): kein Fehler, nur eine Warnung', async () => {
    const server = new FakeServer();
    const keys = await newRing();
    const a = await client(server, keys, [note('n1', doc('Text'))], undefined, {
      wrap: (t) => ({
        ...t,
        compact: async () => {
          throw new HttpStatusError(400);
        },
      }),
    });
    await until(() => online(a) && drained(a));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await expect(a.engine.compact('index')).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});
