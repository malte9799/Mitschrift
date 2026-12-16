import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { handleClientMessage, toB64 } from '../src/protocol';
import { SpaceStore } from '../src/store';
import {
  HttpError,
  INVITE_TTL_MS,
  TICKET_TTL_MS,
  acceptInvite,
  consumeTicket,
  createInvite,
  createSpace,
  deleteAccountData,
  getRole,
  hashToken,
  issueTicket,
  ownedSpaceIds,
  requireRole,
  type Db,
} from '../src/spaces';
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
};
const status = async (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e instanceof HttpError ? e.status : -1));

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob', 'carol']) addUser(t.raw, u);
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
    expect(await status(createInvite(t.db, id, 'bob', 'editor'))).toBe(403);
    expect(await status(createInvite(t.db, id, 'alice', 'owner' as never))).toBe(400);
    const inv = await createInvite(t.db, id, 'alice', 'editor');
    await acceptInvite(t.db, 'bob', inv.token);
    // Auch ein Bearbeiter darf nicht einladen.
    expect(await status(createInvite(t.db, id, 'bob', 'viewer'))).toBe(403);
  });
});

describe('Einladungen', () => {
  it('nimmt Mitglied mit der Rolle der Einladung auf; nur der Hash liegt in der Datenbank', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await createInvite(t.db, id, 'alice', 'viewer');
    expect(await acceptInvite(t.db, 'bob', inv.token)).toEqual({ spaceId: id, role: 'viewer' });
    expect(await getRole(t.db, id, 'bob')).toBe('viewer');
    const rows = t.raw.prepare('SELECT token_hash FROM space_invite').all() as { token_hash: string }[];
    expect(rows[0].token_hash).toBe(await hashToken(inv.token));
    expect(rows[0].token_hash).not.toContain(inv.token);
  });

  it('ist einmalig nutzbar', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await createInvite(t.db, id, 'alice', 'editor');
    await acceptInvite(t.db, 'bob', inv.token);
    expect(await status(acceptInvite(t.db, 'carol', inv.token))).toBe(410);
    expect(await getRole(t.db, id, 'carol')).toBeNull();
  });

  it('läuft ab', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await createInvite(t.db, id, 'alice', 'editor', 1000);
    expect(await status(acceptInvite(t.db, 'bob', inv.token, 1000 + INVITE_TTL_MS))).toBe(410);
    expect(await getRole(t.db, id, 'bob')).toBeNull();
    // Kurz vor Ablauf geht es noch.
    expect(await status(acceptInvite(t.db, 'bob', inv.token, 1000 + INVITE_TTL_MS - 1))).toBe(0);
  });

  it('unbekannter Token: 404; vorhandene Mitglieder behalten ihre Rolle und verbrauchen nichts', async () => {
    const { id } = await createSpace(t.db, 'alice');
    expect(await status(acceptInvite(t.db, 'bob', 'x'.repeat(43)))).toBe(404);
    const inv = await createInvite(t.db, id, 'alice', 'viewer');
    expect((await acceptInvite(t.db, 'alice', inv.token)).role).toBe('owner');
    // Die Einladung ist dadurch nicht verbraucht.
    expect((await acceptInvite(t.db, 'bob', inv.token)).role).toBe('viewer');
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
    const inv = await createInvite(t.db, a.id, 'alice', 'editor');
    await acceptInvite(t.db, 'bob', inv.token);
    const bobTicket = await issueTicket(t.db, a.id, 'bob');
    t.raw.prepare('DELETE FROM space_member WHERE user_id = ?').run('bob');
    expect(await consumeTicket(t.db, a.id, bobTicket.ticket)).toBeNull();
  });

  it('liefert die Rolle für das Durable Object', async () => {
    const { id } = await createSpace(t.db, 'alice');
    const inv = await createInvite(t.db, id, 'alice', 'viewer');
    await acceptInvite(t.db, 'bob', inv.token);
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
    const invMine = await createInvite(t.db, mine.id, 'alice', 'editor');
    await acceptInvite(t.db, 'carol', invMine.token);
    const invTheirs = await createInvite(t.db, theirs.id, 'bob', 'editor');
    await acceptInvite(t.db, 'alice', invTheirs.token);
    await createInvite(t.db, theirs.id, 'bob', 'viewer');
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
    // Bobs Bereich bleibt, samt Bob als Besitzer; Alice ist dort kein Mitglied mehr.
    expect(await getRole(t.db, theirs.id, 'bob')).toBe('owner');
    expect(await getRole(t.db, theirs.id, 'alice')).toBeNull();
    expect(count(`SELECT count(*) n FROM space_invite WHERE space_id = '${theirs.id}'`)).toBe(2);
    // Carol und ihre Sitzung bleiben, ihr Zugriff auf Alices gelöschten Bereich nicht.
    expect(count(`SELECT count(*) n FROM session WHERE userId = 'carol'`)).toBe(1);
    expect(await getRole(t.db, mine.id, 'carol')).toBeNull();
  });
});
