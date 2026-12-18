import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { toB64 } from '../src/protocol';
import {
  MAX_MEMBERS_PER_SHARE,
  REVOKED_KEEP_MS,
  createShare,
  getShare,
  handleShareMessage,
  inviteMember,
  listShareMembers,
  lookupInvitee,
  removeShareMember,
  requireLiveShare,
  revokeShare,
  rotateShare,
  sealMemberKey,
  setMemberRole,
  setShareAccess,
  shareIdsOfAccount,
  shareRoleFor,
  sharedWithMe,
  sharedWithMeOne,
  signShareTicket,
  verifyShareTicket,
} from '../src/shares';
import { RETENTION_MS, runRetention } from '../src/retention';
import { deleteAccountData, hashToken, type Db } from '../src/spaces';
import { SpaceStore } from '../src/store';
import { memorySql } from './nodeSql';
import { addUser, status, testDb } from './testDb';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const sid = (n: number) => `Share${String(n).padStart(17, '0')}`; // 22 Zeichen
const SECRET = 'geheim-fuer-tests-geheim-fuer-tests';
const SEALED = (n: string) => `versiegelt_${n}`;

let t: ReturnType<typeof testDb>;
let db: Db;
const setSub = (user: string, st: string, o: { endedAt?: number } = {}) => {
  t.raw.prepare('DELETE FROM subscription WHERE user_id = ?').run(user);
  t.raw.prepare('INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, ended_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, 0)').run(user, 'beta', 'beta', st, o.endedAt ?? null);
};
/** Konto ohne Schlüssel (hat sich gerade erst angemeldet). */
const addBareUser = (id: string) => {
  t.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)').run(id, id, `${id}@example.com`);
};
const mail = (u: string) => `${u}@example.com`;

beforeEach(() => {
  t = testDb();
  db = t.db;
  for (const u of ['owner', 'anna', 'ben', 'fremd']) addUser(t.raw, u);
  setSub('owner', 'active');
});

describe('Migration 0011: alte Freigaben', () => {
  it('Besitzer = Ersteller, Zugriff aus dem Schreib-Nachweis, Bereich bleibt als Altbestand', async () => {
    const raw = new DatabaseSync(':memory:');
    const dir = join(import.meta.dirname, '../migrations');
    const files = readdirSync(dir).sort();
    for (const f of files.filter((f) => f < '0011')) raw.exec(readFileSync(join(dir, f), 'utf8'));
    raw.prepare('INSERT INTO share (id, space_id, created_by, write_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(sid(1), 'sp1', 'u1', null, 5);
    raw.prepare('INSERT INTO share (id, space_id, created_by, write_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?)').run(sid(2), 'sp1', 'u2', 'a'.repeat(64), 6, 9);
    for (const f of files.filter((f) => f >= '0011')) raw.exec(readFileSync(join(dir, f), 'utf8'));
    const rows = raw.prepare('SELECT * FROM share ORDER BY id').all() as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ id: sid(1), owner_id: 'u1', space_id: 'sp1', kind: 'note', access: 'link_read', key_version: 1, write_hash: null, created_at: 5 });
    expect(rows[1]).toMatchObject({ id: sid(2), owner_id: 'u2', access: 'link_edit', write_hash: 'a'.repeat(64), revoked_at: 9 });
  });
});

describe('Freigabe anlegen: Abo des Besitzers', () => {
  it('ohne Abo: 403 mit Hinweis; mit Abo ok, in jedem Vault (kein Bereich nötig)', async () => {
    expect(await status(createShare(db, 'anna', { id: sid(1) }, NOW))).toBe(403);
    const err = await createShare(db, 'anna', { id: sid(1) }, NOW).catch((e) => e);
    expect(err.code).toBe('subscription_required');
    expect(await status(createShare(db, 'owner', { id: sid(1), kind: 'folder' }, NOW))).toBe(0);
    expect((await getShare(db, sid(1)))).toMatchObject({ owner_id: 'owner', space_id: null, kind: 'folder', access: 'invited' });
  });

  it('Abo endet: neue Freigaben und Einladungen gehen nicht mehr', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    setSub('owner', 'ended', { endedAt: NOW });
    expect(await status(createShare(db, 'owner', { id: sid(2) }, NOW))).toBe(403);
    expect(await status(inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer', sealedKey: SEALED('a'), keyVersion: 1 }, NOW))).toBe(403);
    expect(await status(lookupInvitee(db, 'owner', mail('anna'), NOW))).toBe(403);
  });

  it('prüft ID, Zugriff und Schreib-Nachweis; doppelte ID', async () => {
    expect(await status(createShare(db, 'owner', { id: 'zu-kurz' }, NOW))).toBe(400);
    expect(await status(createShare(db, 'owner', { id: sid(1), access: 'komisch' }, NOW))).toBe(400);
    expect(await status(createShare(db, 'owner', { id: sid(1), access: 'link_edit' }, NOW))).toBe(400);
    expect(await status(createShare(db, 'owner', { id: sid(1), access: 'link_edit', writeHash: 'a'.repeat(64) }, NOW))).toBe(0);
    expect(await status(createShare(db, 'owner', { id: sid(1) }, NOW))).toBe(409);
  });
});

describe('Link-Zugriff', () => {
  const w = 'w'.repeat(43);
  it('„nur Eingeladene“ lehnt den Zugriff nur mit Link serverseitig ab', async () => {
    await createShare(db, 'owner', { id: sid(1), access: 'invited' }, NOW);
    const s = (await getShare(db, sid(1)))!;
    const err = await shareRoleFor(db, s, {}).catch((e) => e);
    expect(err.status).toBe(403);
    expect(err.code).toBe('invite_only');
    expect(await status(shareRoleFor(db, s, { writeSecret: w }))).toBe(403);
  });

  it('Lesen: jeder mit dem Link ist Betrachter; Bearbeiten: Geheimnis macht zum Bearbeiter, falsches 403', async () => {
    await createShare(db, 'owner', { id: sid(1), access: 'link_read' }, NOW);
    await createShare(db, 'owner', { id: sid(2), access: 'link_edit', writeHash: await hashToken(w) }, NOW);
    const read = (await getShare(db, sid(1)))!;
    const edit = (await getShare(db, sid(2)))!;
    expect(await shareRoleFor(db, read, {})).toBe('viewer');
    expect(await status(shareRoleFor(db, read, { writeSecret: w }))).toBe(403);
    expect(await shareRoleFor(db, edit, {})).toBe('viewer');
    expect(await shareRoleFor(db, edit, { writeSecret: w })).toBe('editor');
    expect(await status(shareRoleFor(db, edit, { writeSecret: 'x'.repeat(43) }))).toBe(403);
    expect(JSON.stringify(t.raw.prepare('SELECT * FROM share').all())).not.toContain(w);
  });

  it('Zugriff umstellen: von Bearbeiten auf Lesen verwirft den Nachweis', async () => {
    await createShare(db, 'owner', { id: sid(1), access: 'link_edit', writeHash: await hashToken(w) }, NOW);
    expect(await status(setShareAccess(db, sid(1), 'anna', { access: 'link_read' }))).toBe(404);
    await setShareAccess(db, sid(1), 'owner', { access: 'link_read' });
    const s = (await getShare(db, sid(1)))!;
    expect(s.write_hash).toBeNull();
    expect(await status(shareRoleFor(db, s, { writeSecret: w }))).toBe(403);
  });

  it('Besitzer-Gerät: nur der Besitzer vermittelt (Rolle Bearbeiter), auch bei „nur Eingeladene“', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    const s = (await getShare(db, sid(1)))!;
    expect(await shareRoleFor(db, s, { ownerUserId: 'owner' })).toBe('editor');
    expect(await status(shareRoleFor(db, s, { ownerUserId: 'anna' }))).toBe(403);
  });

  it('Ticket: Rolle, Freigabe, Ablauf und Fälschung', async () => {
    const { ticket } = await signShareTicket(SECRET, sid(1), 'viewer', NOW, { v: 1, a: 'link_read', k: 'l' });
    expect(await verifyShareTicket(SECRET, sid(1), ticket, NOW + 1000)).toMatchObject({ role: 'viewer', v: 1, a: 'link_read', k: 'l' });
    expect(await verifyShareTicket(SECRET, sid(2), ticket, NOW + 1000)).toBeNull();
    expect(await verifyShareTicket(SECRET, sid(1), ticket, NOW + 61_000)).toBeNull();
    expect(await verifyShareTicket('anderes-geheimnis', sid(1), ticket, NOW + 1000)).toBeNull();
    const [body, sig] = ticket.split('.');
    const forged = btoa(JSON.stringify({ s: sid(1), r: 'editor', e: NOW + 50_000 })).replace(/=+$/, '');
    expect(forged).not.toBe(body);
    expect(await verifyShareTicket(SECRET, sid(1), `${forged}.${sig}`, NOW + 1000)).toBeNull();
    expect(await verifyShareTicket(SECRET, sid(1), 'müll', NOW)).toBeNull();
  });
});

describe('Einladen', () => {
  beforeEach(async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
  });

  it('Nachschlagen: nur Besitzer mit Abo; verrät nur Konto und öffentlichen Schlüssel; eigene Adresse und Müll abgelehnt', async () => {
    expect(await lookupInvitee(db, 'owner', 'Anna@Example.com', NOW)).toEqual({ exists: true, publicKey: 'P'.repeat(43) });
    expect(await lookupInvitee(db, 'owner', 'niemand@example.com', NOW)).toEqual({ exists: false });
    expect(await status(lookupInvitee(db, 'owner', mail('owner'), NOW))).toBe(400);
    expect(await status(lookupInvitee(db, 'owner', 'kaputt', NOW))).toBe(400);
    expect(await status(lookupInvitee(db, 'anna', mail('ben'), NOW))).toBe(403);
    // Konto ohne Schlüssel gilt wie „noch kein Konto“.
    addBareUser('neu');
    expect(await lookupInvitee(db, 'owner', mail('neu'), NOW)).toEqual({ exists: false });
  });

  it('Konto vorhanden: Schlüssel versiegelt, Eingeladene öffnet es in „Mit mir geteilt“, ohne eigenes Abo', async () => {
    setSub('anna', 'ended');
    const r = await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'editor', sealedKey: SEALED('anna'), keyVersion: 1 }, NOW);
    expect(r).toMatchObject({ status: 'active', accountExists: true, notify: true });
    const list = await sharedWithMe(db, 'anna');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ shareId: sid(1), role: 'editor', status: 'active', sealedKey: SEALED('anna'), kind: 'note', ownerEmail: mail('owner') });
    expect((await sharedWithMeOne(db, 'anna', sid(1))).sealedKey).toBe(SEALED('anna'));
    expect(await status(sharedWithMeOne(db, 'ben', sid(1)))).toBe(404);
    const s = (await getShare(db, sid(1)))!;
    expect(await shareRoleFor(db, s, { memberUserId: 'anna' })).toBe('editor');
    expect(await status(shareRoleFor(db, s, { memberUserId: 'ben' }))).toBe(403);
    // erneutes Einladen: keine zweite Mail
    expect((await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer', sealedKey: SEALED('anna'), keyVersion: 1 }, NOW)).notify).toBe(false);
    expect(await shareRoleFor(db, s, { memberUserId: 'anna' })).toBe('viewer');
  });

  it('kein Konto: ausstehend, Mail; mit Konto + Schlüsseln versiegelt ein Besitzer-Gerät später', async () => {
    const r = await inviteMember(db, sid(1), 'owner', { email: 'Neu@Example.com', role: 'viewer' }, NOW);
    expect(r).toMatchObject({ email: 'neu@example.com', status: 'pending', accountExists: false, notify: true });
    expect((await listShareMembers(db, sid(1), 'owner')).members[0]).toMatchObject({ email: 'neu@example.com', status: 'pending', publicKey: null });
    // Konto da, aber noch ohne Schlüssel: bleibt ausstehend.
    addBareUser('neu');
    expect((await listShareMembers(db, sid(1), 'owner')).members[0].publicKey).toBeNull();
    expect(await status(sealMemberKey(db, sid(1), 'owner', mail('neu'), SEALED('neu'), 1))).toBe(400);
    // Schlüssel eingerichtet: Besitzer-Gerät sieht den öffentlichen Schlüssel und versiegelt.
    t.raw.prepare('INSERT INTO account_keys (user_id, public_key, enc_private_key, wrapped_amk_recovery, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run('neu', 'Q'.repeat(43), 'p', 'w');
    expect((await listShareMembers(db, sid(1), 'owner')).members[0].publicKey).toBe('Q'.repeat(43));
    const pending = await sharedWithMe(db, 'neu');
    expect(pending[0]).toMatchObject({ status: 'pending', sealedKey: null });
    expect(await status(shareRoleFor(db, (await getShare(db, sid(1)))!, { memberUserId: 'neu' }))).toBe(403);
    await sealMemberKey(db, sid(1), 'owner', mail('neu'), SEALED('neu'), 1);
    expect((await sharedWithMe(db, 'neu'))[0]).toMatchObject({ status: 'active', sealedKey: SEALED('neu') });
    expect(await shareRoleFor(db, (await getShare(db, sid(1)))!, { memberUserId: 'neu' })).toBe('viewer');
  });

  it('nur der Besitzer lädt ein; eigene Adresse, Rolle und Obergrenze', async () => {
    expect(await status(inviteMember(db, sid(1), 'anna', { email: mail('ben'), role: 'viewer' }, NOW))).toBe(404);
    expect(await status(inviteMember(db, sid(1), 'owner', { email: mail('owner'), role: 'viewer' }, NOW))).toBe(400);
    expect(await status(inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'chef' }, NOW))).toBe(400);
    expect(await status(inviteMember(db, sid(1), 'owner', { email: 'x@example.com', role: 'viewer', sealedKey: 'abc', keyVersion: 1 }, NOW))).toBe(400);
    for (let i = 0; i < MAX_MEMBERS_PER_SHARE; i++) await inviteMember(db, sid(1), 'owner', { email: `p${i}@example.com`, role: 'viewer' }, NOW);
    expect(await status(inviteMember(db, sid(1), 'owner', { email: 'zu-viel@example.com', role: 'viewer' }, NOW))).toBe(409);
  });

  it('Rolle ändern wirkt sofort', async () => {
    await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer', sealedKey: SEALED('a'), keyVersion: 1 }, NOW);
    const s = (await getShare(db, sid(1)))!;
    expect(await shareRoleFor(db, s, { memberUserId: 'anna' })).toBe('viewer');
    expect(await status(setMemberRole(db, sid(1), 'anna', mail('anna'), 'editor'))).toBe(404);
    await setMemberRole(db, sid(1), 'owner', mail('anna'), 'editor');
    expect(await shareRoleFor(db, s, { memberUserId: 'anna' })).toBe('editor');
  });
});

describe('Entfernen und Schlüssel erneuern', () => {
  beforeEach(async () => {
    await createShare(db, 'owner', { id: sid(1), access: 'link_edit', writeHash: await hashToken('w'.repeat(43)) }, NOW);
    await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'editor', sealedKey: SEALED('anna1'), keyVersion: 1 }, NOW);
    await inviteMember(db, sid(1), 'owner', { email: mail('ben'), role: 'viewer', sealedKey: SEALED('ben1'), keyVersion: 1 }, NOW);
  });

  it('Entfernen sperrt sofort aus und verlangt die Rotation; Rotation macht den alten Link tot', async () => {
    const before = (await getShare(db, sid(1)))!;
    expect(await shareRoleFor(db, before, { writeSecret: 'w'.repeat(43), keyVersion: 1 })).toBe('editor');
    await removeShareMember(db, sid(1), 'owner', mail('ben'));
    expect(await status(shareRoleFor(db, (await getShare(db, sid(1)))!, { memberUserId: 'ben' }))).toBe(403);
    expect((await listShareMembers(db, sid(1), 'owner')).needsRotation).toBe(true);
    expect(await sharedWithMe(db, 'ben')).toEqual([]);

    // falsche Version / fehlender Schlüssel für Anna
    expect(await status(rotateShare(db, sid(1), 'owner', { version: 3, writeHash: 'b'.repeat(64), keys: [] }))).toBe(409);
    expect(await status(rotateShare(db, sid(1), 'owner', { version: 2, writeHash: 'b'.repeat(64), keys: [] }))).toBe(400);
    expect(await rotateShare(db, sid(1), 'owner', { version: 2, writeHash: 'b'.repeat(64), keys: [{ email: mail('anna'), sealedKey: SEALED('anna2') }] })).toEqual({ keyVersion: 2 });

    const after = (await getShare(db, sid(1)))!;
    expect(after).toMatchObject({ key_version: 2, needs_rotation: 0, write_hash: 'b'.repeat(64) });
    // alter Link (Version 1) und altes Schreib-Geheimnis: tot
    expect((await shareRoleFor(db, after, { keyVersion: 1 }).catch((e) => e)).status).toBe(410);
    expect((await shareRoleFor(db, after, {}).catch((e) => e)).status).toBe(410);
    // Anna liest mit dem neuen Schlüssel weiter
    expect(await shareRoleFor(db, after, { memberUserId: 'anna' })).toBe('editor');
    expect((await sharedWithMeOne(db, 'anna', sid(1))).sealedKey).toBe(SEALED('anna2'));
    expect((await sharedWithMeOne(db, 'anna', sid(1))).keyVersion).toBe(2);
    // neuer Link (Version 2) geht
    expect(await shareRoleFor(db, after, { keyVersion: 2 })).toBe('viewer');
  });

  it('gleichzeitige Rotationen: nur eine gewinnt, die Mitglieder-Schlüssel gehören zum Sieger', async () => {
    await removeShareMember(db, sid(1), 'owner', mail('ben'));
    const r1 = rotateShare(db, sid(1), 'owner', { version: 2, writeHash: 'b'.repeat(64), keys: [{ email: mail('anna'), sealedKey: SEALED('anna-b') }] });
    const r2 = rotateShare(db, sid(1), 'owner', { version: 2, writeHash: 'c'.repeat(64), keys: [{ email: mail('anna'), sealedKey: SEALED('anna-c') }] });
    const res = await Promise.allSettled([r1, r2]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const winner = res[0].status === 'fulfilled' ? 'b' : 'c';
    const share = (await getShare(db, sid(1)))!;
    expect(share).toMatchObject({ key_version: 2, write_hash: winner.repeat(64) });
    expect((await sharedWithMeOne(db, 'anna', sid(1))).sealedKey).toBe(SEALED(`anna-${winner}`));
    // Eine verspätete Rotation mit gleicher Version ändert die Schlüssel nicht mehr.
    expect(await status(rotateShare(db, sid(1), 'owner', { version: 2, writeHash: 'd'.repeat(64), keys: [{ email: mail('anna'), sealedKey: SEALED('anna-d') }] }))).toBe(409);
    expect((await sharedWithMeOne(db, 'anna', sid(1))).sealedKey).toBe(SEALED(`anna-${winner}`));
  });

  it('Ausstehende werden beim Entfernen nicht als Rotation gezählt; Versiegeln mit alter Version wird abgelehnt', async () => {
    await inviteMember(db, sid(1), 'owner', { email: 'spaeter@example.com', role: 'viewer' }, NOW);
    await removeShareMember(db, sid(1), 'owner', 'spaeter@example.com');
    expect((await listShareMembers(db, sid(1), 'owner')).needsRotation).toBe(false);
    await removeShareMember(db, sid(1), 'owner', mail('ben'));
    await rotateShare(db, sid(1), 'owner', { version: 2, writeHash: 'b'.repeat(64), keys: [{ email: mail('anna'), sealedKey: SEALED('anna2') }] });
    expect(await status(sealMemberKey(db, sid(1), 'owner', mail('anna'), SEALED('x'), 1))).toBe(409);
    expect(await status(removeShareMember(db, sid(1), 'owner', mail('ben')))).toBe(404);
  });
});

describe('Widerruf', () => {
  it('nur der Besitzer; danach 410, wiederholbar; Personen verlieren den Zugriff', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer', sealedKey: SEALED('a'), keyVersion: 1 }, NOW);
    expect(await status(revokeShare(db, sid(1), 'anna', NOW))).toBe(404);
    expect(await status(revokeShare(db, sid(9), 'owner', NOW))).toBe(404);
    expect(await status(revokeShare(db, sid(1), 'owner', NOW))).toBe(0);
    expect(await status(requireLiveShare(db, sid(1)))).toBe(410);
    expect(await status(requireLiveShare(db, sid(5)))).toBe(404);
    expect(await status(revokeShare(db, sid(1), 'owner', NOW + 5))).toBe(0);
    expect((await getShare(db, sid(1)))?.revoked_at).toBe(NOW);
    expect(await sharedWithMe(db, 'anna')).toEqual([]);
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

  it('Ordner-Raum (multi): mehrere Dokumente erlaubt', () => {
    handleShareMessage(store, msg(update('a'), 'doc1'), 'editor', false, undefined, true);
    expect(JSON.parse(handleShareMessage(store, msg(update('b'), 'doc2'), 'editor', false, undefined, true).reply!).t).toBe('ack');
    expect(store.usage().rows).toBe(2);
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
  it('widerrufene Freigaben bleiben 30 Tage als Zeile, dann werden sie entfernt', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    await createShare(db, 'owner', { id: sid(2) }, NOW);
    await revokeShare(db, sid(1), 'owner', NOW);
    const deps = { wipeSpace: async () => undefined };
    await runRetention(db, deps, NOW + REVOKED_KEEP_MS - DAY);
    expect((await shareIdsOfAccount(db, 'owner')).sort()).toEqual([sid(1), sid(2)]);
    const s = await runRetention(db, deps, NOW + REVOKED_KEEP_MS + DAY);
    expect(s.rows.share).toBe(1);
    expect(await shareIdsOfAccount(db, 'owner')).toEqual([sid(2)]);
  });

  it('Konto löschen: eigene Freigaben und Einladungen an die Adresse verschwinden', async () => {
    await createShare(db, 'owner', { id: sid(1) }, NOW);
    setSub('fremd', 'active');
    await createShare(db, 'fremd', { id: sid(2) }, NOW);
    await inviteMember(db, sid(1), 'owner', { email: mail('anna'), role: 'viewer', sealedKey: SEALED('a'), keyVersion: 1 }, NOW);
    await inviteMember(db, sid(2), 'fremd', { email: mail('owner'), role: 'viewer', sealedKey: SEALED('o'), keyVersion: 1 }, NOW);
    expect(await shareIdsOfAccount(db, 'owner')).toEqual([sid(1)]);
    await deleteAccountData(db, 'owner', mail('owner'));
    expect(await shareIdsOfAccount(db, 'owner')).toEqual([]);
    expect(await shareIdsOfAccount(db, 'fremd')).toEqual([sid(2)]);
    expect(t.raw.prepare('SELECT COUNT(*) AS n FROM share_member').get()).toEqual({ n: 0 });
  });
});
