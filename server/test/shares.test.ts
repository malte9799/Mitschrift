import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { spaceEntitled } from '../src/billing/entitlement';
import { toB64 } from '../src/protocol';
import { REVOKED_KEEP_MS, MAX_SHARES_PER_SPACE, createShare, getShare, handleShareMessage, requireLiveShare, revokeShare, shareIdsOfAccount, shareIdsOfSpace, shareRoleFor, signShareTicket, verifyShareTicket } from '../src/shares';
import { RETENTION_MS, runRetention } from '../src/retention';
import { deleteAccountData, hashToken, type Db } from '../src/spaces';
import { SpaceStore } from '../src/store';
import { memorySql } from './nodeSql';
import { addUser, status, testDb } from './testDb';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const sid = (n: number) => `Share${String(n).padStart(17, '0')}`; // 22 Zeichen
const SECRET = 'geheim-fuer-tests-geheim-fuer-tests';
const HASHED = async (w: string) => hashToken(w);

let t: ReturnType<typeof testDb>;
let db: Db;
const setSub = (user: string, status: string, o: { endedAt?: number; provider?: string } = {}) => {
  t.raw.prepare('DELETE FROM subscription WHERE user_id = ?').run(user);
  t.raw
    .prepare('INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, ended_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, 0)')
    .run(user, o.provider ?? 'beta', 'beta', status, o.endedAt ?? null);
};
let k = 0;
const space = (owner: string) => {
  const id = `space-${++k}`;
  t.raw.prepare('INSERT INTO space (id, owner_id, created_at) VALUES (?, ?, 0)').run(id, owner);
  t.raw.prepare("INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', 0)").run(id, owner);
  return id;
};
const member = (spaceId: string, user: string, role: string) => t.raw.prepare('INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, ?, ?, 0)').run(spaceId, user, role);

beforeEach(() => {
  t = testDb();
  db = t.db;
  for (const u of ['owner', 'editor', 'viewer', 'fremd']) addUser(t.raw, u);
  setSub('owner', 'active');
});

describe('Freigabe anlegen: Abo des Bereichs-Besitzers', () => {
  it('ohne Abo des Besitzers: 403 mit Hinweis', async () => {
    setSub('owner', 'ended', { endedAt: NOW - DAY });
    t.raw.prepare('DELETE FROM subscription WHERE user_id = ?').run('owner');
    const sp = space('owner');
    expect(await status(createShare(db, sp, 'owner', { id: sid(1) }, NOW))).toBe(403);
    const err = await createShare(db, sp, 'owner', { id: sid(1) }, NOW).catch((e) => e);
    expect(err.code).toBe('subscription_required');
    expect(await shareIdsOfSpace(db, sp)).toEqual([]);
  });

  it('mit Abo: ok; Bearbeiter ohne eigenes Abo darf (der Besitzer zahlt), Betrachter und Fremde nicht', async () => {
    const sp = space('owner');
    member(sp, 'editor', 'editor');
    member(sp, 'viewer', 'viewer');
    setSub('editor', 'ended');
    expect(await status(createShare(db, sp, 'owner', { id: sid(1) }, NOW))).toBe(0);
    expect(await status(createShare(db, sp, 'editor', { id: sid(2) }, NOW))).toBe(0);
    expect(await status(createShare(db, sp, 'viewer', { id: sid(3) }, NOW))).toBe(403);
    expect(await status(createShare(db, sp, 'fremd', { id: sid(4) }, NOW))).toBe(403);
  });

  it('Abo des Besitzers endet: neue Freigaben gehen nicht mehr, der Bereich gilt als pausiert', async () => {
    const sp = space('owner');
    await createShare(db, sp, 'owner', { id: sid(1) }, NOW);
    expect(await spaceEntitled(db, sp, NOW)).toBe(true);
    setSub('owner', 'ended', { endedAt: NOW });
    expect(await spaceEntitled(db, sp, NOW)).toBe(false);
    expect(await status(createShare(db, sp, 'owner', { id: sid(2) }, NOW))).toBe(403);
    // Die bestehende Freigabe bleibt (lesbar), es wird nichts gelöscht.
    expect((await getShare(db, sid(1)))?.revoked_at).toBeNull();
  });

  it('prüft Form der ID und des Schreib-Nachweises; doppelte ID und Obergrenze', async () => {
    const sp = space('owner');
    expect(await status(createShare(db, sp, 'owner', { id: 'zu-kurz' }, NOW))).toBe(400);
    expect(await status(createShare(db, sp, 'owner', { id: sid(1), writeHash: 'nicht-hex' }, NOW))).toBe(400);
    expect(await status(createShare(db, sp, 'owner', { id: sid(1), writeHash: 'a'.repeat(64) }, NOW))).toBe(0);
    expect(await status(createShare(db, sp, 'owner', { id: sid(1) }, NOW))).toBe(409);
    for (let i = 2; i <= MAX_SHARES_PER_SPACE; i++) await createShare(db, sp, 'owner', { id: sid(i) }, NOW);
    expect(await status(createShare(db, sp, 'owner', { id: sid(999) }, NOW))).toBe(409);
  });
});

describe('Zugriff und Tickets', () => {
  it('Rolle: ohne Geheimnis Betrachter, richtiges Geheimnis Bearbeiter, falsches 403; Lese-Link kennt kein Geheimnis', async () => {
    const sp = space('owner');
    const w = 'w'.repeat(43);
    await createShare(db, sp, 'owner', { id: sid(1), writeHash: await HASHED(w) }, NOW);
    await createShare(db, sp, 'owner', { id: sid(2) }, NOW);
    const edit = (await getShare(db, sid(1)))!;
    const read = (await getShare(db, sid(2)))!;
    expect(await shareRoleFor(db, edit, {})).toBe('viewer');
    expect(await shareRoleFor(db, edit, { writeSecret: w })).toBe('editor');
    expect(await status(shareRoleFor(db, edit, { writeSecret: 'x'.repeat(43) }))).toBe(403);
    expect(await status(shareRoleFor(db, read, { writeSecret: w }))).toBe(403);
    // Gespeichert ist nur der Hash, nie das Geheimnis.
    expect(JSON.stringify(t.raw.prepare('SELECT * FROM share').all())).not.toContain(w);
  });

  it('Mitglieder-Gerät (Vermittler): nur mit Schreibrecht im Bereich', async () => {
    const sp = space('owner');
    member(sp, 'editor', 'editor');
    member(sp, 'viewer', 'viewer');
    await createShare(db, sp, 'owner', { id: sid(1) }, NOW);
    const s = (await getShare(db, sid(1)))!;
    expect(await shareRoleFor(db, s, { relayUserId: 'owner' })).toBe('editor');
    expect(await shareRoleFor(db, s, { relayUserId: 'editor' })).toBe('editor');
    expect(await status(shareRoleFor(db, s, { relayUserId: 'viewer' }))).toBe(403);
    expect(await status(shareRoleFor(db, s, { relayUserId: 'fremd' }))).toBe(403);
  });

  it('Ticket: Rolle, Freigabe, Ablauf und Fälschung', async () => {
    const { ticket } = await signShareTicket(SECRET, sid(1), 'viewer', NOW);
    expect(await verifyShareTicket(SECRET, sid(1), ticket, NOW + 1000)).toBe('viewer');
    expect(await verifyShareTicket(SECRET, sid(2), ticket, NOW + 1000)).toBeNull();
    expect(await verifyShareTicket(SECRET, sid(1), ticket, NOW + 61_000)).toBeNull();
    expect(await verifyShareTicket('anderes-geheimnis', sid(1), ticket, NOW + 1000)).toBeNull();
    // Rolle im Ticket ändern: Signatur passt nicht mehr.
    const [body, sig] = ticket.split('.');
    const forged = btoa(JSON.stringify({ s: sid(1), r: 'editor', e: NOW + 50_000 })).replace(/=+$/, '');
    expect(forged).not.toBe(body);
    expect(await verifyShareTicket(SECRET, sid(1), `${forged}.${sig}`, NOW + 1000)).toBeNull();
    expect(await verifyShareTicket(SECRET, sid(1), 'müll', NOW)).toBeNull();
    expect(await verifyShareTicket(SECRET, sid(1), '', NOW)).toBeNull();
  });
});

describe('Widerruf', () => {
  it('Bearbeiter und Besitzer widerrufen, Fremde und Betrachter nicht; danach 410, wiederholbar', async () => {
    const sp = space('owner');
    member(sp, 'editor', 'editor');
    member(sp, 'viewer', 'viewer');
    await createShare(db, sp, 'owner', { id: sid(1) }, NOW);
    expect((await requireLiveShare(db, sid(1))).id).toBe(sid(1));
    expect(await status(revokeShare(db, sid(1), 'fremd', NOW))).toBe(403);
    expect(await status(revokeShare(db, sid(1), 'viewer', NOW))).toBe(403);
    expect(await status(revokeShare(db, sid(9), 'owner', NOW))).toBe(404);
    expect(await status(revokeShare(db, sid(1), 'editor', NOW))).toBe(0);
    expect(await status(requireLiveShare(db, sid(1)))).toBe(410);
    expect(await status(requireLiveShare(db, sid(5)))).toBe(404);
    expect(await status(revokeShare(db, sid(1), 'owner', NOW + 5))).toBe(0);
    expect((await getShare(db, sid(1)))?.revoked_at).toBe(NOW);
  });
});

describe('Nachrichten im Freigabe-Raum', () => {
  const update = (text = 'x') => {
    const d = new Y.Doc();
    d.getText('t').insert(0, text);
    return toB64(Y.encodeStateAsUpdate(d));
  };
  const msg = (data: string, docId = 'doc1', id = 1) => JSON.stringify({ t: 'update', id, docId, data });
  let store: SpaceStore;
  beforeEach(() => void (store = new SpaceStore(memorySql())));

  it('Lese-Link: Update wird abgelehnt und nicht gespeichert', () => {
    const r = handleShareMessage(store, msg(update()), 'viewer');
    expect(JSON.parse(r.reply!)).toMatchObject({ t: 'error', message: 'Nur Lesezugriff' });
    expect(r.broadcast).toBeUndefined();
    expect(store.usage().rows).toBe(0);
  });

  it('Bearbeiten-Link: Update wird gespeichert und weitergereicht', () => {
    const r = handleShareMessage(store, msg(update()), 'editor');
    expect(JSON.parse(r.reply!).t).toBe('ack');
    expect(JSON.parse(r.broadcast!).t).toBe('update');
    expect(store.usage().rows).toBe(1);
  });

  it('Betrachter-Präsenz wird verworfen, die von Bearbeitern weitergegeben', () => {
    const aware = JSON.stringify({ t: 'aware', data: 'AAAA' });
    expect(handleShareMessage(store, aware, 'viewer')).toEqual({});
    expect(handleShareMessage(store, aware, 'editor').broadcast).toBeTruthy();
  });

  it('nur ein Dokument, und eine Größenbegrenzung', () => {
    handleShareMessage(store, msg(update('a'), 'doc1'), 'editor');
    expect(JSON.parse(handleShareMessage(store, msg(update('b'), 'doc2'), 'editor').reply!).message).toMatch(/nur ein Dokument/);
    expect(store.usage().rows).toBe(1);
    const full = handleShareMessage(store, msg(update('c'), 'doc1'), 'editor', false, 10);
    expect(JSON.parse(full.reply!)).toMatchObject({ t: 'error', code: 'full' });
    expect(store.usage().rows).toBe(1);
  });

  it('pausiert: Bearbeiter schreiben nicht (code paused)', () => {
    expect(JSON.parse(handleShareMessage(store, msg(update()), 'editor', true).reply!)).toMatchObject({ t: 'error', code: 'paused' });
    expect(store.usage().rows).toBe(0);
  });
});

describe('Aufräumen und Löschen', () => {
  it('der tägliche Lauf löscht Freigaben zusammen mit ihrem Bereich (auch die Durable Objects)', async () => {
    const sp = space('owner');
    const other = space('fremd');
    setSub('fremd', 'active');
    await createShare(db, sp, 'owner', { id: sid(1) }, NOW);
    await createShare(db, sp, 'owner', { id: sid(2) }, NOW);
    await createShare(db, other, 'fremd', { id: sid(3) }, NOW);
    setSub('owner', 'ended', { endedAt: NOW - RETENTION_MS - DAY });
    const wipedShares: string[] = [];
    const wipedSpaces: string[] = [];
    await runRetention(db, { wipeSpace: async (id) => void wipedSpaces.push(id), wipeShare: async (id) => void wipedShares.push(id) }, NOW);
    expect(wipedSpaces).toEqual([sp]);
    expect(wipedShares.sort()).toEqual([sid(1), sid(2)]);
    expect(await shareIdsOfSpace(db, sp)).toEqual([]);
    expect(await shareIdsOfSpace(db, other)).toEqual([sid(3)]);
  });

  it('widerrufene Freigaben bleiben 30 Tage als Zeile, dann werden sie entfernt', async () => {
    const sp = space('owner');
    await createShare(db, sp, 'owner', { id: sid(1) }, NOW);
    await createShare(db, sp, 'owner', { id: sid(2) }, NOW);
    await revokeShare(db, sid(1), 'owner', NOW);
    const deps = { wipeSpace: async () => undefined };
    await runRetention(db, deps, NOW + REVOKED_KEEP_MS - DAY);
    expect(await shareIdsOfSpace(db, sp)).toEqual([sid(1), sid(2)]);
    const s = await runRetention(db, deps, NOW + REVOKED_KEEP_MS + DAY);
    expect(s.rows.share).toBe(1);
    expect(await shareIdsOfSpace(db, sp)).toEqual([sid(2)]);
  });

  it('Konto löschen: Freigaben des Kontos und seiner Bereiche verschwinden', async () => {
    const sp = space('owner');
    const theirs = space('fremd');
    member(theirs, 'owner', 'editor');
    setSub('fremd', 'active');
    await createShare(db, sp, 'owner', { id: sid(1) }, NOW);
    await createShare(db, theirs, 'owner', { id: sid(2) }, NOW);
    await createShare(db, theirs, 'fremd', { id: sid(3) }, NOW);
    expect((await shareIdsOfAccount(db, 'owner')).sort()).toEqual([sid(1), sid(2)]);
    await deleteAccountData(db, 'owner', 'owner@example.com');
    expect(await shareIdsOfSpace(db, sp)).toEqual([]);
    expect(await shareIdsOfSpace(db, theirs)).toEqual([sid(3)]);
  });
});
