import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleClientMessage, kickUser, toB64 } from '../src/protocol';
import { SpaceStore } from '../src/store';
import {
  HttpError,
  INVITE_TTL_MS,
  TICKET_TTL_MS,
  acceptInvite,
  createInvite,
  getMember,
  getMemberKeys,
  grantMemberKeys,
  listMembers,
  putOwnKey,
  removeMember,
  rotateSpaceKey,
  userSpaces,
  consumeTicket,
  createSpace,
  deleteAccountData,
  getRole,
  hashToken,
  issueTicket,
  ownedSpaceIds,
  requireRole,
  deleteSpaceRows,
  setSpaceName,
  throwIfGone,
  type Db,
} from '../src/spaces';
import { runRetention, SPACE_GONE_KEEP_MS } from '../src/retention';
import { memorySql } from './nodeSql';

/** Echte Migrationen gegen SQLite im Speicher (D1 ist SQLite). */
function testDb(): { db: Db; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, '../migrations');
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), 'utf8'));
  const db: Db = {
    async all(sql, ...p) {
      return raw.prepare(sql).all(...(p as never[])) as never;
    },
    async batch(stmts) {
      raw.exec('BEGIN');
      try {
        for (const [sql, ...p] of stmts) raw.prepare(sql).run(...(p as never[]));
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { db, raw };
}

const addUser = (raw: DatabaseSync, id: string, email = `${id}@example.com`) => {
  raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)').run(id, id, email);
  raw.prepare('INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, 0, ?, 0, 0, ?)').run(`s-${id}`, `t-${id}`, id);
  raw.prepare('INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, 0)').run(`a-${id}`, id, 'github', id);
  // Eigene Bereiche brauchen ein Abo: Beta-Zugang für alle Testnutzer (die Regeln selbst: billing.test.ts).
  raw.prepare("INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, updated_at) VALUES (?, 'beta', 'beta', 'active', 0, 0)").run(id);
};
const PUB = 'P'.repeat(43);
const INV = { encSecret: 'ZW5jcnlwdGVk'.repeat(5), keyVersion: 1 };
const PROOF = 'Q'.repeat(43);
const invite = (spaceId: string, user: string, role: string, now?: number) => createInvite(t.db, spaceId, user, role as 'editor', INV, now);
const accept = (user: string, token: string, now?: number) => acceptInvite(t.db, user, token, PROOF, now);
/** Einladung annehmen und als Besitzer freigeben (mit Schlüsseln für alle Versionen). */
const joinAs = async (spaceId: string, owner: string, user: string, role: string) => {
  const inv = await invite(spaceId, owner, role);
  await accept(user, inv.token);
  await grantMemberKeys(t.db, spaceId, owner, user, [{ version: 1, wrapped: 'V1'.repeat(10) }]);
};
const status = async (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e instanceof HttpError ? e.status : -1));

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob', 'carol']) {
    addUser(t.raw, u);
    t.raw.prepare('INSERT INTO account_keys (user_id, public_key, enc_private_key, wrapped_amk_recovery, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run(u, PUB, 'priv', 'amk');
  }
});

describe('Bereiche und Rollen', () => {
  it('Ersteller wird Besitzer, Fremde haben keine Rolle und bekommen 403', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await getRole(t.db, id, 'alice')).toBe('owner');
    expect(await getRole(t.db, id, 'bob')).toBeNull();
    expect(await status(requireRole(t.db, id, 'bob'))).toBe(403);
    expect(await requireRole(t.db, id, 'alice', 'owner')).toBe('owner');
  });

  it('Einladungen erstellt nur der Besitzer', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(invite(id, 'bob', 'editor'))).toBe(403);
    expect(await status(invite(id, 'alice', 'owner' as never))).toBe(400);
    const inv = await invite(id, 'alice', 'editor');
    await accept('bob', inv.token);
    // Auch ein Bearbeiter darf nicht einladen.
    expect(await status(invite(id, 'bob', 'viewer'))).toBe(403);
  });
});

describe('Einladungen', () => {
  it('nimmt Mitglied mit der Rolle der Einladung auf; nur der Hash liegt in der Datenbank', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await invite(id, 'alice', 'viewer');
    expect(await accept('bob', inv.token)).toEqual({ spaceId: id, role: 'viewer', status: 'pending_key' });
    expect(await getMember(t.db, id, 'bob')).toEqual({ role: 'viewer', status: 'pending_key' });
    const rows = t.raw.prepare('SELECT token_hash FROM space_invite').all() as { token_hash: string }[];
    expect(rows[0].token_hash).toBe(await hashToken(inv.token));
    expect(rows[0].token_hash).not.toContain(inv.token);
  });

  it('ist einmalig nutzbar', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await invite(id, 'alice', 'editor');
    await accept('bob', inv.token);
    expect(await status(accept('carol', inv.token))).toBe(410);
    expect(await getRole(t.db, id, 'carol')).toBeNull();
  });

  it('läuft ab', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await invite(id, 'alice', 'editor', 1000);
    expect(await status(accept('bob', inv.token, 1000 + INVITE_TTL_MS))).toBe(410);
    expect(await getRole(t.db, id, 'bob')).toBeNull();
    // Kurz vor Ablauf geht es noch.
    expect(await status(accept('bob', inv.token, 1000 + INVITE_TTL_MS - 1))).toBe(0);
  });

  it('unbekannter Token: 404; vorhandene Mitglieder behalten ihre Rolle und verbrauchen nichts', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(accept('bob', 'x'.repeat(43)))).toBe(404);
    const inv = await invite(id, 'alice', 'viewer');
    expect((await accept('alice', inv.token)).role).toBe('owner');
    // Die Einladung ist dadurch nicht verbraucht.
    expect((await accept('bob', inv.token)).role).toBe('viewer');
  });
});

describe('WebSocket-Tickets', () => {
  it('Mitglied bekommt ein Ticket, Fremde nicht', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(issueTicket(t.db, id, 'bob'))).toBe(403);
    const { ticket } = await issueTicket(t.db, id, 'alice');
    expect(await consumeTicket(t.db, id, ticket)).toEqual({ userId: 'alice', role: 'owner' });
  });

  it('gilt nur einmal', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const { ticket } = await issueTicket(t.db, id, 'alice');
    expect(await consumeTicket(t.db, id, ticket)).not.toBeNull();
    expect(await consumeTicket(t.db, id, ticket)).toBeNull();
  });

  it('läuft nach 60 s ab', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const { ticket } = await issueTicket(t.db, id, 'alice', 5000);
    expect(await consumeTicket(t.db, id, ticket, 5000 + TICKET_TTL_MS)).toBeNull();
    const again = await issueTicket(t.db, id, 'alice', 5000);
    expect(await consumeTicket(t.db, id, again.ticket, 5000 + TICKET_TTL_MS - 1)).not.toBeNull();
  });

  it('gilt nur für den Bereich, für den es ausgestellt wurde, und nur solange man Mitglied ist', async () => {
    const a = await createSpace(t.db, 'alice');
    const b = await createSpace(t.db, 'alice');
    const { ticket } = await issueTicket(t.db, a.id, 'alice');
    expect(await consumeTicket(t.db, b.id, ticket)).toBeNull();
    await joinAs(a.id, 'alice', 'bob', 'editor');
    const bobTicket = await issueTicket(t.db, a.id, 'bob');
    t.raw.prepare('DELETE FROM space_member WHERE user_id = ?').run('bob');
    expect(await consumeTicket(t.db, a.id, bobTicket.ticket)).toBeNull();
  });

  it('liefert die Rolle für das Durable Object', async () => {
    const { id } = await createSpace(t.db, 'alice');
    await joinAs(id, 'alice', 'bob', 'viewer');
    const { ticket } = await issueTicket(t.db, id, 'bob');
    expect((await consumeTicket(t.db, id, ticket))?.role).toBe('viewer');
  });
});

describe('Lesezugriff im Protokoll', () => {
  const upd = JSON.stringify({ t: 'update', id: 1, docId: 'doc', data: toB64(new Uint8Array([1, 2])) });
  it('Betrachter dürfen keine Updates schreiben, Bearbeiter schon', () => {
    const store = new SpaceStore(memorySql());
    const viewer = handleClientMessage(store, upd, 'viewer');
    expect(JSON.parse(viewer.reply!)).toMatchObject({ t: 'error', id: 1 });
    expect(viewer.broadcast).toBeUndefined();
    expect(store.list(0, 10).updates).toHaveLength(0);
    expect(JSON.parse(handleClientMessage(store, upd, 'editor').reply!).t).toBe('ack');
    expect(JSON.parse(handleClientMessage(store, upd, 'owner').reply!).t).toBe('ack');
  });

  it('Präsenz (Cursor) dürfen auch Betrachter senden', () => {
    const store = new SpaceStore(memorySql());
    const r = handleClientMessage(store, JSON.stringify({ t: 'aware', data: 'AAAA' }), 'viewer');
    expect(JSON.parse(r.broadcast!).t).toBe('aware');
  });
});

describe('Konto löschen', () => {
  it('entfernt Konto, Sitzungen, Mitgliedschaften, Einladungen und eigene Bereiche – nichts von anderen', async () => {
    const mine = await createSpace(t.db, 'alice');
    const theirs = await createSpace(t.db, 'bob');
    await joinAs(mine.id, 'alice', 'carol', 'editor');
    await joinAs(theirs.id, 'bob', 'alice', 'editor');
    await invite(theirs.id, 'bob', 'viewer');
    await issueTicket(t.db, mine.id, 'alice');
    await issueTicket(t.db, theirs.id, 'alice');
    t.raw.prepare('INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (1, ?, ?, 0, 0, 0)').run('sign-in-otp-alice@example.com', 'x');

    expect(await ownedSpaceIds(t.db, 'alice')).toEqual([mine.id]);
    await deleteAccountData(t.db, 'alice', 'Alice@Example.com');

    const count = (sql: string) => (t.raw.prepare(sql).get() as { n: number }).n;
    expect(count(`SELECT count(*) n FROM "user" WHERE id = 'alice'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM session WHERE userId = 'alice'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM account WHERE userId = 'alice'`)).toBe(0);
    expect(count('SELECT count(*) n FROM verification')).toBe(0);
    expect(count(`SELECT count(*) n FROM space WHERE id = '${mine.id}'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM space_member WHERE space_id = '${mine.id}' OR user_id = 'alice'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM space_invite WHERE space_id = '${mine.id}'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM ws_ticket WHERE user_id = 'alice'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM space_key WHERE user_id = 'alice' OR space_id = '${mine.id}'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM account_keys WHERE user_id = 'alice'`)).toBe(0);
    expect(count(`SELECT count(*) n FROM account_keys WHERE user_id = 'bob'`)).toBe(1);
    // Bobs Bereich bleibt, samt Bob als Besitzer; Alice ist dort kein Mitglied mehr.
    expect(await getRole(t.db, theirs.id, 'bob')).toBe('owner');
    expect(await getRole(t.db, theirs.id, 'alice')).toBeNull();
    expect(count(`SELECT count(*) n FROM space_invite WHERE space_id = '${theirs.id}'`)).toBe(1); // nur Bobs offene Einladung; die, mit der Alice beitrat, geht mit ihr
    // Carol und ihre Sitzung bleiben, ihr Zugriff auf Alices gelöschten Bereich nicht.
    expect(count(`SELECT count(*) n FROM session WHERE userId = 'carol'`)).toBe(1);
    expect(await getRole(t.db, mine.id, 'carol')).toBeNull();
  });
});

describe('Schlüssel (Phase 2)', () => {
  it('Bereich mit Schlüssel anlegen: Besitzer-Schlüssel Version 1 liegt dabei; vergebene ID wird abgelehnt', async () => {
    const id = 'A'.repeat(22);
    await createSpace(t.db, 'alice', { id, wrappedKey: 'WRAPPED' });
    expect(await getMemberKeys(t.db, id, 'alice')).toEqual({ current: 1, keys: [{ version: 1, wrapped: 'WRAPPED' }] });
    expect(await status(createSpace(t.db, 'bob', { id }))).toBe(409);
    expect(await status(createSpace(t.db, 'bob', { id: 'zu kurz!' }))).toBe(400);
  });

  it('Einladung braucht ein verschlüsseltes Einladungs-Geheimnis; ohne Konto-Schlüssel des Eingeladenen 409', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(createInvite(t.db, id, 'alice', 'editor', { encSecret: undefined, keyVersion: 1 }))).toBe(400);
    const inv = await invite(id, 'alice', 'editor');
    t.raw.prepare("DELETE FROM account_keys WHERE user_id = 'bob'").run();
    expect(await status(accept('bob', inv.token))).toBe(409);
    // Der Versuch verbraucht die Einladung nicht.
    t.raw.prepare('INSERT INTO account_keys (user_id, public_key, enc_private_key, wrapped_amk_recovery, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run('bob', PUB, 'p', 'a');
    expect(await status(accept('bob', inv.token))).toBe(0);
  });

  it('Eingeladene sind `pending_key`: kein Zugriff, kein Ticket, keine Schlüssel – bis ein Besitzer sie freigibt', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await invite(id, 'alice', 'editor');
    await accept('bob', inv.token);
    expect(await getRole(t.db, id, 'bob')).toBeNull();
    expect(await status(issueTicket(t.db, id, 'bob'))).toBe(403);
    expect(await status(getMemberKeys(t.db, id, 'bob'))).toBe(403);
    expect(await status(listMembers(t.db, id, 'bob'))).toBe(403);
    const list = await listMembers(t.db, id, 'alice');
    const bob = list.members.find((m) => m.userId === 'bob')!;
    expect(bob).toMatchObject({ status: 'pending_key', publicKey: PUB, proof: PROOF, invite: { encSecret: INV.encSecret, keyVersion: 1 } });
    // Nur der Besitzer gibt frei.
    expect(await status(grantMemberKeys(t.db, id, 'bob', 'bob', [{ version: 1, wrapped: 'X' }]))).toBe(403);
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 1, wrapped: 'W1' }]))).toBe(0);
    expect(await getRole(t.db, id, 'bob')).toBe('editor');
    expect(await getMemberKeys(t.db, id, 'bob')).toEqual({ current: 1, keys: [{ version: 1, wrapped: 'W1' }] });
    // Zweites Mal: nicht mehr wartend.
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 1, wrapped: 'W1' }]))).toBe(409);
  });

  it('Freigabe verlangt alle Versionen des Bereichs-Schlüssels', async () => {
    const { id } = await createSpace(t.db, 'alice');
    t.raw.prepare('UPDATE space SET key_version = 2 WHERE id = ?').run(id);
    const inv = await invite(id, 'alice', 'viewer');
    await accept('bob', inv.token);
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 2, wrapped: 'W' }]))).toBe(409);
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 1, wrapped: 'W' }, { version: 3, wrapped: 'W' }]))).toBe(409);
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 1, wrapped: 'W' }, { version: 2, wrapped: 'W' }]))).toBe(0);
    expect((await getMemberKeys(t.db, id, 'bob')).keys.map((k) => k.version)).toEqual([1, 2]);
  });

  it('Altbestand: einmalig eigenen Schlüssel ablegen, danach nicht überschreiben', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(putOwnKey(t.db, id, 'alice', 1, 'LEGACY'))).toBe(0);
    expect(await status(putOwnKey(t.db, id, 'alice', 1, 'OTHER'))).toBe(409);
    expect(await status(putOwnKey(t.db, id, 'alice', 2, 'X'))).toBe(400);
    expect(await status(putOwnKey(t.db, id, 'bob', 1, 'X'))).toBe(403);
    expect((await getMemberKeys(t.db, id, 'alice')).keys).toEqual([{ version: 1, wrapped: 'LEGACY' }]);
  });

  it('Bereichsliste zeigt eigene Mitgliedschaften samt Status', async () => {
    const a = await createSpace(t.db, 'alice');
    const inv = await invite(a.id, 'alice', 'viewer');
    await accept('bob', inv.token);
    expect(await userSpaces(t.db, 'bob')).toEqual([{ id: a.id, role: 'viewer', status: 'pending_key', nameEnc: null, createdAt: expect.any(Number) }]);
    expect(await userSpaces(t.db, 'carol')).toEqual([]);
  });
});

describe('Mitglied entfernen und Schlüssel rotieren', () => {
  const wrappedFor = (users: string[]) => users.map((userId) => ({ userId, wrapped: `W2-${userId}` }));

  it('Entfernen löscht Mitgliedschaft, verpackte Schlüssel und Tickets; nur der Besitzer darf, nicht sich selbst', async () => {
    const { id } = await createSpace(t.db, 'alice', { wrappedKey: 'W1' });
    await joinAs(id, 'alice', 'bob', 'editor');
    await joinAs(id, 'alice', 'carol', 'viewer');
    const { ticket } = await issueTicket(t.db, id, 'bob');
    expect(await status(removeMember(t.db, id, 'bob', 'carol'))).toBe(403);
    expect(await status(removeMember(t.db, id, 'alice', 'alice'))).toBe(400);
    expect(await status(removeMember(t.db, id, 'alice', 'niemand'))).toBe(404);
    expect(await removeMember(t.db, id, 'alice', 'bob')).toEqual({ needsRotation: true });
    expect(await getMember(t.db, id, 'bob')).toBeNull();
    expect(await status(getMemberKeys(t.db, id, 'bob'))).toBe(403);
    expect(await status(issueTicket(t.db, id, 'bob'))).toBe(403);
    expect(await consumeTicket(t.db, id, ticket)).toBeNull();
    const count = (sql: string) => (t.raw.prepare(sql).get() as { n: number }).n;
    expect(count(`SELECT count(*) n FROM space_key WHERE user_id = 'bob'`)).toBe(0);
    // Die anderen behalten alles.
    expect(await getRole(t.db, id, 'carol')).toBe('viewer');
    expect(count(`SELECT count(*) n FROM space_key WHERE user_id = 'carol'`)).toBe(1);
    expect((await listMembers(t.db, id, 'alice')).needsRotation).toBe(true);
  });

  it('Wartende Mitglieder zu entfernen braucht keine Rotation (sie hatten nie einen Schlüssel)', async () => {
    const { id } = await createSpace(t.db, 'alice', { wrappedKey: 'W1' });
    await accept('bob', (await invite(id, 'alice', 'editor')).token);
    expect(await removeMember(t.db, id, 'alice', 'bob')).toEqual({ needsRotation: false });
    expect((await listMembers(t.db, id, 'alice')).needsRotation).toBe(false);
  });

  it('Rotation: neue Version für alle aktiven Mitglieder, Besitzer-Pflicht, genau die richtige Version', async () => {
    const { id } = await createSpace(t.db, 'alice', { wrappedKey: 'W1' });
    await joinAs(id, 'alice', 'bob', 'editor');
    await joinAs(id, 'alice', 'carol', 'editor');
    await removeMember(t.db, id, 'alice', 'carol');
    expect(await status(rotateSpaceKey(t.db, id, 'bob', 2, wrappedFor(['alice', 'bob'])))).toBe(403);
    expect(await status(rotateSpaceKey(t.db, id, 'alice', 3, wrappedFor(['alice', 'bob'])))).toBe(409); // falsche Version
    expect(await status(rotateSpaceKey(t.db, id, 'alice', 2, wrappedFor(['alice'])))).toBe(409); // Bob fehlt
    expect(await status(rotateSpaceKey(t.db, id, 'alice', 2, wrappedFor(['alice', 'bob', 'carol'])))).toBe(409); // Carol ist raus
    expect(await status(rotateSpaceKey(t.db, id, 'alice', 2, wrappedFor(['alice', 'alice', 'bob'])))).toBe(409);
    expect((await getMemberKeys(t.db, id, 'alice')).current).toBe(1);
    expect(await rotateSpaceKey(t.db, id, 'alice', 2, wrappedFor(['alice', 'bob']))).toEqual({ version: 2 });
    expect(await getMemberKeys(t.db, id, 'bob')).toEqual({ current: 2, keys: [{ version: 1, wrapped: 'V1'.repeat(10) }, { version: 2, wrapped: 'W2-bob' }] });
    expect((await listMembers(t.db, id, 'alice')).needsRotation).toBe(false);
    // Zweimal dieselbe Version: nein.
    expect(await status(rotateSpaceKey(t.db, id, 'alice', 2, wrappedFor(['alice', 'bob'])))).toBe(409);
  });

  it('neue Mitglieder nach der Rotation brauchen alle Versionen', async () => {
    const { id } = await createSpace(t.db, 'alice', { wrappedKey: 'W1' });
    await rotateSpaceKey(t.db, id, 'alice', 2, wrappedFor(['alice']));
    await accept('bob', (await invite(id, 'alice', 'viewer')).token);
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 2, wrapped: 'X' }]))).toBe(409);
    expect(await status(grantMemberKeys(t.db, id, 'alice', 'bob', [{ version: 1, wrapped: 'X' }, { version: 2, wrapped: 'Y' }]))).toBe(0);
  });

  it('schließt die Verbindungen des entfernten Nutzers (und nur seine)', () => {
    const mk = (userId: string) => ({ closed: null as null | [number, string], deserializeAttachment: () => ({ role: 'editor', userId }), close(c?: number, r?: string) { this.closed = [c ?? 0, r ?? '']; } });
    const [b1, b2, c1] = [mk('bob'), mk('bob'), mk('carol')];
    expect(kickUser([b1, c1, b2], 'bob')).toBe(2);
    expect(b1.closed?.[0]).toBe(4403);
    expect(b2.closed?.[0]).toBe(4403);
    expect(c1.closed).toBeNull();
    expect(kickUser([c1], 'niemand')).toBe(0);
  });
});

describe('Sync je Vault: Name, Liste, Löschen', () => {
  const NAME = 'bmFtZS1lbmNyeXB0ZWQ';

  it('legt den verschlüsselten Namen beim Erstellen ab, listet ihn für das eigene Konto und lässt ihn nur den Besitzer ändern', async () => {
    const { id } = await createSpace(t.db, 'alice', { nameEnc: NAME });
    expect(await userSpaces(t.db, 'alice')).toEqual([{ id, role: 'owner', status: 'active', nameEnc: NAME, createdAt: expect.any(Number) }]);
    // Nur Base64url: Klartext mit Leerzeichen oder Umlauten wird abgelehnt.
    expect(await status(createSpace(t.db, 'alice', { nameEnc: 'Mein Vault' }))).toBe(400);
    await setSpaceName(t.db, id, 'alice', 'bmV1ZXItbmFtZQ');
    expect((await userSpaces(t.db, 'alice'))[0].nameEnc).toBe('bmV1ZXItbmFtZQ');
    expect(await status(setSpaceName(t.db, id, 'bob', NAME))).toBe(403);
    expect(await status(setSpaceName(t.db, id, 'alice', 'kein base64!'))).toBe(400);
    // Ein Bereich ohne Namen (Altbestand) bleibt gültig.
    const old = await createSpace(t.db, 'alice');
    expect((await userSpaces(t.db, 'alice')).find((s) => s.id === old.id)?.nameEnc).toBeNull();
  });

  it('Löschen: nur der Besitzer; danach 410 statt 403, die Liste ist leer, Zeilen sind weg', async () => {
    const { id } = await createSpace(t.db, 'alice', { nameEnc: NAME });
    expect(await status(deleteSpaceRows(t.db, id, 'bob'))).toBe(403);
    expect((await userSpaces(t.db, 'alice')).length).toBe(1);
    await deleteSpaceRows(t.db, id, 'alice');
    expect(await userSpaces(t.db, 'alice')).toEqual([]);
    for (const table of ['space', 'space_member', 'space_key']) {
      expect(t.raw.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'space' ? 'id' : 'space_id'} = ?`).get(id)).toEqual({ n: 0 });
    }
    // Jede Abfrage nach dem Löschen, die eine Mitgliedschaft braucht: 410 (Gerät schaltet den Sync lokal aus).
    expect(await status(requireRole(t.db, id, 'alice'))).toBe(410);
    expect(await status(getMemberKeys(t.db, id, 'alice'))).toBe(410);
    expect(await status(issueTicket(t.db, id, 'alice'))).toBe(410);
    expect(await status(throwIfGone(t.db, id))).toBe(410);
    // Eine nie vergebene ID bleibt 403.
    expect(await status(requireRole(t.db, 'x'.repeat(22), 'alice'))).toBe(403);
  });

  it('der Aufräum-Lauf entfernt Grabsteine nach einem Jahr', async () => {
    const { id } = await createSpace(t.db, 'alice');
    await deleteSpaceRows(t.db, id, 'alice');
    const deps = { wipeSpace: async () => undefined };
    expect((await runRetention(t.db, deps, Date.now() + SPACE_GONE_KEEP_MS - 60_000)).rows.space_gone).toBe(0);
    expect(await status(requireRole(t.db, id, 'alice'))).toBe(410);
    expect((await runRetention(t.db, deps, Date.now() + SPACE_GONE_KEEP_MS + 60_000)).rows.space_gone).toBe(1);
    expect(await status(requireRole(t.db, id, 'alice'))).toBe(403);
  });
});
