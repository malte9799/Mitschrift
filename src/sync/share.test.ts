import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FakeShareServer } from '../../server/test/fakeShare';
import { FIELD } from './engine';
import { SHARE_DOC_KEY, ShareSession, buildShareUrl, hashWriteSecret, newShareCredentials, parseShareFragment, parseSharePath, shareKeyRing, validShareEntry } from './share';
import { docIdFor, encrypt, generateSecret, pack, toBase64 } from './crypto';

const sessions: ShareSession[] = [];
async function open(server: FakeShareServer, key: string, o: { writeSecret?: string; relay?: boolean } = {}) {
  const t = server.client(o);
  const s = new ShareSession({ keys: await shareKeyRing(key), transport: t, backoff: [10] });
  sessions.push(s);
  s.start();
  return { s, t };
}
async function until(cond: () => boolean, ms = 3000) {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('Zeit abgelaufen');
    await new Promise((r) => setTimeout(r, 5));
  }
}
const paragraphs = (d: Y.Doc) => d.getXmlFragment(FIELD).toArray().map((p) => String((p as Y.XmlElement).toString().replace(/<[^>]+>/g, '')));
const type = (d: Y.Doc, text: string) => {
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [new Y.XmlText(text)]);
  d.getXmlFragment(FIELD).push([p]);
};
afterEach(() => sessions.splice(0).forEach((s) => s.stop()));

describe('Link und Fragment', () => {
  it('der Schlüssel steht nach dem #, nie im Pfad', () => {
    const c = newShareCredentials('edit');
    const url = buildShareUrl({ shareId: c.shareId, key: c.key, writeSecret: c.writeSecret }, 'https://notes.maltee.dev');
    const u = new URL(url);
    expect(u.pathname).toBe(`/s/${c.shareId}`);
    expect(u.search).toBe('');
    expect(u.pathname + u.search).not.toContain(c.key);
    expect(parseSharePath(u.pathname)).toBe(c.shareId);
    expect(parseShareFragment(u.hash)).toEqual({ key: c.key, writeSecret: c.writeSecret });
  });

  it('Lese-Link hat kein Schreib-Geheimnis; kaputte Fragmente werden abgelehnt', () => {
    const c = newShareCredentials('read');
    expect(c.writeSecret).toBeUndefined();
    expect(parseShareFragment(`#k=${c.key}`)).toEqual({ key: c.key });
    expect(parseShareFragment('')).toBeNull();
    expect(parseShareFragment('#k=zu-kurz')).toBeNull();
    expect(parseShareFragment(`#k=${c.key}&w=kaputt`)).toBeNull();
    expect(parseSharePath('/s/zu-kurz')).toBeNull();
  });

  it('Schreib-Nachweis ist ein SHA-256-Hex, der Server kann daraus nichts ableiten', async () => {
    const h = await hashWriteSecret('abc');
    expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('Einträge im Index werden geprüft', () => {
    const k = generateSecret();
    expect(validShareEntry({ noteId: 'n', key: k, role: 'read', createdAt: 1 })).toBe(true);
    expect(validShareEntry({ noteId: 'n', key: k, role: 'edit', createdAt: 1 })).toBe(false);
    expect(validShareEntry({ noteId: 'n', key: k, role: 'edit', writeSecret: 'w', createdAt: 1 })).toBe(true);
    expect(validShareEntry(null)).toBe(false);
  });
});

describe('Verschlüsselung der Freigabe', () => {
  it('der richtige Schlüssel liest, ein falscher scheitert sauber (kein Müll im Dokument)', async () => {
    const key = generateSecret();
    const server = new FakeShareServer();
    const owner = await open(server, key, { relay: true });
    await until(() => owner.s.getStatus().conn === 'online');
    type(owner.s.doc, 'Geheimer Text');
    await until(() => owner.s.getStatus().pending === 0);
    expect(server.rows()).toBeGreaterThan(0);

    const good = await open(server, key);
    await until(() => good.s.getStatus().synced);
    expect(paragraphs(good.s.doc)).toEqual(['Geheimer Text']);

    const bad = await open(server, generateSecret());
    await until(() => bad.s.getStatus().conn === 'bad-key');
    expect(bad.s.getStatus().synced).toBe(false);
    expect(paragraphs(bad.s.doc)).toEqual([]);
    expect(bad.s.getStatus().error).toMatch(/Schlüssel/);
  });

  it('der Server speichert nur Chiffretext', async () => {
    const key = generateSecret();
    const server = new FakeShareServer();
    const owner = await open(server, key, { relay: true });
    await until(() => owner.s.getStatus().conn === 'online');
    type(owner.s.doc, 'Klartext-Marker');
    await until(() => owner.s.getStatus().pending === 0);
    const raw = JSON.stringify(server.store.list(0, 100).updates.map((u) => [...u.data]));
    const plain = [...new TextEncoder().encode('Klartext-Marker')].join(',');
    expect(raw.includes(plain)).toBe(false);
    expect(server.log.every((m) => !m.msg.includes('Klartext-Marker'))).toBe(true);
  });
});

describe('Schreibschutz', () => {
  it('Lese-Link: der Server lehnt Updates ab, auch wenn ein Client sie trotzdem schickt', async () => {
    const key = generateSecret();
    const server = new FakeShareServer('w'.repeat(43));
    const editor = await open(server, key, { writeSecret: 'w'.repeat(43) });
    await until(() => editor.s.getStatus().conn === 'online');
    type(editor.s.doc, 'Vom Bearbeiter');
    await until(() => editor.s.getStatus().pending === 0);
    const before = server.rows();

    const reader = await open(server, key);
    await until(() => reader.s.getStatus().synced);
    expect(reader.s.getStatus().role).toBe('viewer');
    expect(reader.s.canWrite).toBe(false);

    // Ein böswilliger Client schreibt am Schutz im Browser vorbei: echtes, gültig verschlüsseltes Update über seine Verbindung.
    const forged = new Y.Doc();
    type(forged, 'Gefälscht');
    const ring = await shareKeyRing(key);
    const data = toBase64(await encrypt(ring, pack(SHARE_DOC_KEY, Y.encodeStateAsUpdate(forged))));
    const replies: string[] = [];
    const t = server.client();
    const conn = t.connect({
      onOpen: () => conn.send(JSON.stringify({ t: 'update', id: 1, docId: 'x', data })),
      onMessage: (m) => replies.push(m),
      onClose: () => undefined,
      onDenied: () => undefined,
    });
    await until(() => replies.length > 0);
    expect(JSON.parse(replies[0])).toMatchObject({ t: 'error', id: 1, message: 'Nur Lesezugriff' });
    expect(server.rows()).toBe(before);
    expect(paragraphs(editor.s.doc)).toEqual(['Vom Bearbeiter']);
    conn.close();
  });

  it('Bearbeiten-Link: das Schreib-Geheimnis genügt, ein falsches wird abgelehnt', async () => {
    const key = generateSecret();
    const w = generateSecret();
    const server = new FakeShareServer(w);
    const a = await open(server, key, { writeSecret: w });
    const viewer = await open(server, key);
    await until(() => a.s.getStatus().conn === 'online' && viewer.s.getStatus().conn === 'online');
    expect(a.s.getStatus().role).toBe('editor');
    type(a.s.doc, 'Hallo');
    await until(() => paragraphs(viewer.s.doc).length === 1);
    expect(paragraphs(viewer.s.doc)).toEqual(['Hallo']);

    const wrong = await open(server, key, { writeSecret: generateSecret() });
    await until(() => wrong.s.getStatus().conn === 'denied');
  });

  it('Betrachter sind unsichtbar: ihre Präsenz erreicht niemanden, die von Bearbeitern schon', async () => {
    const key = generateSecret();
    const w = generateSecret();
    const server = new FakeShareServer(w);
    const a = await open(server, key, { writeSecret: w });
    const b = await open(server, key, { writeSecret: w });
    const viewer = await open(server, key);
    await until(() => [a, b, viewer].every((c) => c.s.getStatus().conn === 'online'));
    a.s.awareness.setLocalStateField('user', { name: 'Anna' });
    await until(() => [...b.s.awareness.getStates().values()].some((st) => (st as { user?: { name: string } }).user?.name === 'Anna'));
    // Der Betrachter sieht Bearbeiter, aber sendet selbst nichts.
    expect(viewer.s.awareness.getLocalState()).toBeNull();
    // Selbst eine erzwungene Präsenz eines Betrachters wird vom Server nicht weitergegeben.
    const before = server.log.length;
    const conn = viewer.t.connect({ onOpen: () => conn.send(JSON.stringify({ t: 'aware', data: 'AAAA' })), onMessage: () => undefined, onClose: () => undefined, onDenied: () => undefined });
    await new Promise((r) => setTimeout(r, 50));
    expect(server.log.length).toBeGreaterThan(before);
    expect([...a.s.awareness.getStates().keys()].filter((id) => id !== a.s.doc.clientID && id !== b.s.doc.clientID)).toEqual([]);
    conn.close();
  });

  it('der Raum hält genau ein Dokument', async () => {
    const key = generateSecret();
    const w = generateSecret();
    const server = new FakeShareServer(w);
    const a = await open(server, key, { writeSecret: w });
    await until(() => a.s.getStatus().conn === 'online');
    type(a.s.doc, 'Eins');
    await until(() => a.s.getStatus().pending === 0);
    const ring = await shareKeyRing(key);
    const other = toBase64(await encrypt(ring, pack('n:fremd', new Uint8Array([0, 0]))));
    const replies: string[] = [];
    const t = server.client({ writeSecret: w });
    const conn = t.connect({
      onOpen: () => conn.send(JSON.stringify({ t: 'update', id: 7, docId: 'anderesDokument', data: other })),
      onMessage: (m) => replies.push(m),
      onClose: () => undefined,
      onDenied: () => undefined,
    });
    await until(() => replies.length > 0);
    expect(JSON.parse(replies[0]).message).toMatch(/nur ein Dokument/);
    conn.close();
    expect(await docIdFor(ring, SHARE_DOC_KEY)).toBeTruthy();
  });
});

describe('Widerruf und Pause', () => {
  it('nach dem Widerruf scheitert jedes Verbinden (410), offene Sitzungen merken es beim Neuverbinden', async () => {
    const key = generateSecret();
    const server = new FakeShareServer();
    const a = await open(server, key);
    await until(() => a.s.getStatus().conn === 'online');
    server.revoke();
    await until(() => a.s.getStatus().conn === 'revoked');
    const late = await open(server, key);
    await until(() => late.s.getStatus().conn === 'revoked');
    expect(late.s.getStatus().synced).toBe(false);
  });

  it('pausiert: Bearbeiter lesen weiter, ihre Änderungen bleiben in der Warteschlange und gehen nach der Pause raus', async () => {
    const key = generateSecret();
    const w = generateSecret();
    const server = new FakeShareServer(w);
    server.paused = true;
    const a = await open(server, key, { writeSecret: w });
    await until(() => a.s.getStatus().paused);
    expect(a.s.canWrite).toBe(false);
    type(a.s.doc, 'Wartet');
    await new Promise((r) => setTimeout(r, 40));
    expect(server.rows()).toBe(0);
    expect(a.s.getStatus().pending).toBe(1);
    // Abo wieder da, Verbindung neu aufgebaut: die Änderung geht raus.
    server.paused = false;
    server.setOnline(a.t.net, false);
    server.setOnline(a.t.net, true);
    await until(() => a.s.getStatus().pending === 0, 4000);
    expect(server.rows()).toBe(1);
  });
});
