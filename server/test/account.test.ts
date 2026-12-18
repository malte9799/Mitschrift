import { beforeEach, describe, expect, it } from 'vitest';
import { accountOverview, deletionPreview } from '../src/account';
import { rewrapRecovery, getAccountKeys } from '../src/accountKeys';
import { cancelUserSubscription } from '../src/billing/routes';
import { betaProvider, type BillingProvider } from '../src/billing/provider';
import { rateLimit } from '../src/pairing';
import { setSocketRole, kickUser, type Socket } from '../src/protocol';
import { SpaceStore } from '../src/store';
import {
  acceptInvite,
  createInvite,
  createSpace,
  deleteAccountData,
  deleteSpaceRows,
  getMember,
  getRole,
  grantMemberKeys,
  leaveSpace,
  listMembers,
  removeMember,
  setMemberRole,
  userSpaces,
} from '../src/spaces';
import { memorySql } from './nodeSql';
import { status, testDb } from './testDb';

const INV = { encSecret: 'ZW5jcnlwdGVk'.repeat(5), keyVersion: 1 };
const PROOF = 'Q'.repeat(43);

let t: ReturnType<typeof testDb>;

/** Konto mit Sitzung, Anmeldeweg, Schlüsseln und Beta-Zugang. */
function addAccount(id: string) {
  t.raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)').run(id, id, `${id}@example.com`);
  t.raw.prepare('INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, 0, ?, 0, 0, ?)').run(`s-${id}`, `t-${id}`, id);
  t.raw.prepare("INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?, ?, 'github', ?, 0, 0)").run(`a-${id}`, id, id);
  t.raw.prepare('INSERT INTO account_keys (user_id, public_key, enc_private_key, wrapped_amk_recovery, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run(id, 'P'.repeat(43), 'priv', 'amk');
  t.raw.prepare("INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, updated_at) VALUES (?, 'beta', 'beta', 'active', 0, 0)").run(id);
}

const join = async (spaceId: string, owner: string, user: string, role: 'editor' | 'viewer') => {
  const inv = await createInvite(t.db, spaceId, owner, role, INV);
  await acceptInvite(t.db, user, inv.token, PROOF);
  await grantMemberKeys(t.db, spaceId, owner, user, [{ version: 1, wrapped: 'V1'.repeat(10) }]);
};

beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob', 'carol']) addAccount(u);
});

describe('Konto löschen: keine Zeile des Nutzers bleibt', () => {
  /** Alle Tabellen der Datenbank, damit eine neue Tabelle diesen Test nicht unbemerkt umgeht. */
  const tables = () => (t.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name).sort();

  /** Jede Tabelle, jeder Wert: Konto-ID oder E-Mail-Adresse (auch als Teil eines Texts) darf nirgends mehr vorkommen. */
  const leftovers = (id: string, email: string) => {
    const hits: string[] = [];
    for (const name of tables()) {
      for (const row of t.raw.prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]) {
        for (const [col, v] of Object.entries(row)) {
          const s = typeof v === 'string' ? v.toLowerCase() : '';
          if (s && (s.includes(id) || s.includes(email.toLowerCase()))) hits.push(`${name}.${col}=${s}`);
        }
      }
    }
    return hits;
  };

  it('kennt alle Tabellen (neue Tabelle: hier und in deleteAccountData berücksichtigen)', () => {
    expect(tables()).toEqual(
      ['account', 'account_keys', 'app_login', 'billing_event', 'd1_migrations', 'device_grant', 'passkey', 'passkey_wrap', 'pairing', 'rate_limit', 'session', 'share', 'share_gone', 'share_member', 'space', 'space_gone', 'space_invite', 'space_key', 'space_member', 'subscription', 'user', 'verification', 'ws_ticket']
        .filter((n) => n !== 'd1_migrations')
        .sort(),
    );
  });

  it('löscht Zeilen in jeder Tabelle, auch in fremden Bereichen; fremde Daten bleiben', async () => {
    // Eigene Konto-ID mit eindeutiger Kennung, damit Treffer sicher zu diesem Konto gehören.
    const id = 'u-zoe-0001';
    addAccount(id);
    t.raw.prepare("UPDATE \"user\" SET name = 'Zoe', email = 'zoe@example.com' WHERE id = ?").run(id);
    const mine = await createSpace(t.db, id);
    const mine2 = await createSpace(t.db, id);
    const theirs = await createSpace(t.db, 'bob');
    await join(mine.id, id, 'carol', 'editor');
    await join(theirs.id, 'bob', id, 'editor');
    const usedInvite = await createInvite(t.db, theirs.id, 'bob', 'viewer', INV);
    await acceptInvite(t.db, 'carol', usedInvite.token, PROOF);
    t.raw.prepare('UPDATE space_invite SET used_by = ? WHERE space_id = ?').run(id, theirs.id);
    await createInvite(t.db, mine2.id, id, 'viewer', INV);
    t.raw.prepare('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, 9)').run('h1', mine.id, id);
    t.raw.prepare('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, 9)').run('h2', theirs.id, id);
    t.raw.prepare('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, 9)').run('h3', 'user-channel', id);
    t.raw.prepare("INSERT INTO passkey_wrap (user_id, credential_id, salt, wrapped_amk, label, created_at) VALUES (?, 'cred', 's', 'w', 'Mac', 0)").run(id);
    t.raw.prepare("INSERT INTO device_grant (id, kind, user_id, created_at, expires_at) VALUES ('g1', 'request', ?, 0, 9)").run(id);
    t.raw.prepare("INSERT INTO app_login (id, challenge, status, user_id, created_at, expires_at) VALUES ('al1', 'c', 'approved', ?, 0, 9)").run(id);
    t.raw.prepare("INSERT INTO pairing (id, poll_hash, device_key, created_at, expires_at, status, approver_id) VALUES ('p1', 'h', 'k', 0, 9, 'approved', ?)").run(id);
    t.raw.prepare("INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('v1', 'sign-in-otp-zoe@example.com', 'x', 0, 0, 0)").run();
    t.raw.prepare("INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('v2', ?, 'x', 0, 0, 0)").run(`change-email-otp-${id}:neu@example.org`);
    t.raw.prepare("INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('v3', 'sign-in-otp-bob@example.com', 'x', 0, 0, 0)").run();
    await rateLimit(t.db, 'otp-mail:zoe@example.com', 5, 1000);
    await rateLimit(t.db, `unlock:${id}`, 5, 1000);
    await rateLimit(t.db, `unlock-offer:${id}`, 5, 1000);
    await rateLimit(t.db, 'otp-mail:bob@example.com', 5, 1000);
    t.raw.prepare("INSERT INTO billing_event (id, provider, received_at) VALUES ('evt', 'beta', 0)").run();
    // Link-Freigaben: eine in Zoes Bereich, eine von Zoe in Bobs Bereich (beide verschwinden), eine von Bob (bleibt).
    for (const [sid, space, by] of [['ShareZoe00000000000001', mine.id, id], ['ShareZoe00000000000002', theirs.id, id], ['ShareBob00000000000003', theirs.id, 'bob']]) {
      t.raw.prepare('INSERT INTO share (id, owner_id, space_id, created_by, created_at) VALUES (?, ?, ?, ?, 0)').run(sid, by, space, by);
    }

    // Vorher steckt der Nutzer in vielen Tabellen.
    expect(leftovers(id, 'zoe@example.com').length).toBeGreaterThan(15);

    await deleteAccountData(t.db, id, 'Zoe@Example.com');
    expect(leftovers(id, 'zoe@example.com')).toEqual([]);

    // Fremde Daten bleiben: Bob, Carol, Bobs Bereich samt Bob, Bobs Einladung (die nicht von Alice war).
    const count = (sql: string) => (t.raw.prepare(sql).get() as { n: number }).n;
    expect(count(`SELECT count(*) n FROM "user"`)).toBe(3);
    expect(await getRole(t.db, theirs.id, 'bob')).toBe('owner');
    expect(await getRole(t.db, theirs.id, id)).toBeNull();
    expect(count(`SELECT count(*) n FROM space WHERE id IN ('${mine.id}', '${mine2.id}')`)).toBe(0);
    expect(count(`SELECT count(*) n FROM space_member WHERE space_id IN ('${mine.id}', '${mine2.id}')`)).toBe(0);
    expect(await getRole(t.db, mine.id, 'carol')).toBeNull();
    expect(count(`SELECT count(*) n FROM verification WHERE id = 'v3'`)).toBe(1);
    expect(count(`SELECT count(*) n FROM rate_limit WHERE key = 'otp-mail:bob@example.com'`)).toBe(1);
    expect(count('SELECT count(*) n FROM session')).toBe(3);
    expect(count('SELECT count(*) n FROM share')).toBe(1);
    expect(count('SELECT count(*) n FROM subscription')).toBe(3);
    // In Bobs Bereich kannte Alice den Schlüssel: Er muss rotiert werden.
    expect((await listMembers(t.db, theirs.id, 'bob')).needsRotation).toBe(true);
  });

  it('Konto ohne alles: keine Fehler; leere ID wird abgelehnt (würde sonst alles treffen)', async () => {
    await deleteAccountData(t.db, 'bob', 'bob@example.com');
    expect(await status(deleteAccountData(t.db, '', ''))).toBe(-1);
    expect((t.raw.prepare('SELECT count(*) n FROM "user"').get() as { n: number }).n).toBe(2);
  });

  it('Vorschau nennt Mitglieder eigener Bereiche und zählt fremde Mitgliedschaften', async () => {
    const mine = await createSpace(t.db, 'alice');
    const theirs = await createSpace(t.db, 'bob');
    await join(mine.id, 'alice', 'carol', 'viewer');
    await join(theirs.id, 'bob', 'alice', 'editor');
    const p = await deletionPreview(t.db, 'alice');
    expect(p.memberships).toBe(1);
    expect(p.ownedSpaces).toEqual([{ id: mine.id, others: [{ name: 'carol', email: 'carol@example.com', role: 'viewer' }] }]);
  });
});

describe('Abo beim Löschen kündigen', () => {
  it('Beta: nichts zu kündigen; ohne Abo: null', async () => {
    expect(await cancelUserSubscription(t.db, 'alice')).toEqual({ provider: 'beta' });
    t.raw.exec("DELETE FROM subscription WHERE user_id = 'alice'");
    expect(await cancelUserSubscription(t.db, 'alice')).toBeNull();
  });

  it('echter Anbieter: wird mit den Kennungen aufgerufen; Fehler brechen ab', async () => {
    t.raw.exec("UPDATE subscription SET provider = 'fake', provider_customer_id = 'cus_1', provider_subscription_id = 'sub_1' WHERE user_id = 'alice'");
    const calls: unknown[] = [];
    const fake: BillingProvider = { ...betaProvider, name: 'fake', cancelSubscription: async (s) => void calls.push(s) };
    expect(await cancelUserSubscription(t.db, 'alice', {}, () => fake)).toEqual({ provider: 'fake' });
    expect(calls).toEqual([{ userId: 'alice', customerId: 'cus_1', subscriptionId: 'sub_1' }]);
    const broken: BillingProvider = { ...fake, cancelSubscription: async () => Promise.reject(new Error('down')) };
    expect(await status(cancelUserSubscription(t.db, 'alice', {}, () => broken))).toBe(502);
    // Anbieter unbekannt, aber ein Abo läuft dort: abbrechen.
    expect(await status(cancelUserSubscription(t.db, 'alice', {}, () => undefined))).toBe(502);
  });
});

describe('Bereiche: Rollen, Verlassen, Löschen', () => {
  it('Rolle ändert nur der Besitzer, nur zwischen Bearbeiten und Lesen, nie die eigene', async () => {
    const { id } = await createSpace(t.db, 'alice');
    await join(id, 'alice', 'bob', 'editor');
    await join(id, 'alice', 'carol', 'viewer');
    expect(await status(setMemberRole(t.db, id, 'bob', 'carol', 'editor'))).toBe(403);
    expect(await status(setMemberRole(t.db, id, 'carol', 'bob', 'viewer'))).toBe(403);
    expect(await status(setMemberRole(t.db, id, 'alice', 'bob', 'owner'))).toBe(400);
    expect(await status(setMemberRole(t.db, id, 'alice', 'alice', 'viewer'))).toBe(400);
    expect(await status(setMemberRole(t.db, id, 'alice', 'nobody', 'viewer'))).toBe(404);
    expect(await setMemberRole(t.db, id, 'alice', 'bob', 'viewer')).toEqual({ role: 'viewer' });
    expect(await getRole(t.db, id, 'bob')).toBe('viewer');
    // Fremde Bereiche: wer dort nicht Besitzer ist, ändert nichts.
    const other = await createSpace(t.db, 'bob');
    expect(await status(setMemberRole(t.db, other.id, 'alice', 'bob', 'viewer'))).toBe(403);
  });

  it('Verlassen: Mitglied geht, Schlüssel und Tickets verschwinden, Rotation wird vorgemerkt; Besitzer kann nicht', async () => {
    const { id } = await createSpace(t.db, 'alice');
    await join(id, 'alice', 'bob', 'editor');
    t.raw.prepare('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, 9)').run('hb', id, 'bob');
    expect(await status(leaveSpace(t.db, id, 'alice'))).toBe(400);
    expect(await status(leaveSpace(t.db, id, 'carol'))).toBe(404);
    expect(await leaveSpace(t.db, id, 'bob')).toEqual({ needsRotation: true });
    expect(await getMember(t.db, id, 'bob')).toBeNull();
    expect((t.raw.prepare("SELECT count(*) n FROM space_key WHERE user_id = 'bob'").get() as { n: number }).n).toBe(0);
    expect((t.raw.prepare("SELECT count(*) n FROM ws_ticket WHERE user_id = 'bob'").get() as { n: number }).n).toBe(0);
    expect((await listMembers(t.db, id, 'alice')).needsRotation).toBe(true);
    // Wartendes Mitglied ohne Schlüssel: keine Rotation nötig.
    const inv = await createInvite(t.db, id, 'alice', 'viewer', INV);
    await acceptInvite(t.db, 'carol', inv.token, PROOF);
    expect(await leaveSpace(t.db, id, 'carol')).toEqual({ needsRotation: false });
  });

  it('Löschen: nur der Besitzer; alle Zeilen des Bereichs verschwinden, andere Bereiche bleiben', async () => {
    const a = await createSpace(t.db, 'alice');
    const b = await createSpace(t.db, 'alice');
    await join(a.id, 'alice', 'bob', 'editor');
    await createInvite(t.db, a.id, 'alice', 'viewer', INV);
    t.raw.prepare('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, 9)').run('ha', a.id, 'bob');
    expect(await status(deleteSpaceRows(t.db, a.id, 'bob'))).toBe(403);
    expect(await status(deleteSpaceRows(t.db, a.id, 'carol'))).toBe(403);
    await deleteSpaceRows(t.db, a.id, 'alice');
    for (const tbl of ['space_member', 'space_key', 'space_invite', 'ws_ticket']) expect((t.raw.prepare(`SELECT count(*) n FROM ${tbl} WHERE space_id = ?`).get(a.id) as { n: number }).n).toBe(0);
    expect((t.raw.prepare('SELECT count(*) n FROM space WHERE id = ?').get(a.id) as { n: number }).n).toBe(0);
    expect(await userSpaces(t.db, 'bob')).toEqual([]);
    expect(await getRole(t.db, b.id, 'alice')).toBe('owner');
    // Gelöscht, aber nicht vergessen: 410 statt 403 (Grabstein), damit Geräte den Sync lokal ausschalten.
    expect(await status(deleteSpaceRows(t.db, a.id, 'alice'))).toBe(410);
  });

  it('Überblick: eigene und geteilte Bereiche mit Rolle, Besitzer und Mitgliedern', async () => {
    const mine = await createSpace(t.db, 'alice');
    const theirs = await createSpace(t.db, 'bob');
    await join(theirs.id, 'bob', 'alice', 'viewer');
    await join(mine.id, 'alice', 'carol', 'editor');
    const o = await accountOverview(t.db, 'alice');
    const rows = o.map((s) => [s.id, s.role, s.owner?.email, s.members.map((m) => `${m.email}:${m.role}`).sort()]);
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual([mine.id, 'owner', 'alice@example.com', ['alice@example.com:owner', 'carol@example.com:editor']]);
    expect(rows).toContainEqual([theirs.id, 'viewer', 'bob@example.com', ['alice@example.com:viewer', 'bob@example.com:owner']]);
    expect(await accountOverview(t.db, 'carol')).toHaveLength(1);
    t.raw.exec('DELETE FROM space_member');
    expect(await accountOverview(t.db, 'alice')).toEqual([]);
  });

  it('Verbindungen: neue Rolle gilt sofort für alle Verbindungen des Mitglieds; Entfernen schließt sie', () => {
    const mk = (userId: string, role: string) => {
      let att: unknown = { userId, role };
      const closed: number[] = [];
      const ws: Socket & { att: () => unknown; closed: number[] } = {
        deserializeAttachment: () => att,
        serializeAttachment: (v) => void (att = v),
        close: (c) => void closed.push(c ?? 0),
        att: () => att,
        closed,
      };
      return ws;
    };
    const [a1, a2, b] = [mk('bob', 'editor'), mk('bob', 'editor'), mk('carol', 'editor')];
    expect(setSocketRole([a1, a2, b], 'bob', 'viewer')).toBe(2);
    expect(a1.att()).toEqual({ userId: 'bob', role: 'viewer' });
    expect(b.att()).toEqual({ userId: 'carol', role: 'editor' });
    expect(kickUser([a1, a2, b], 'bob')).toBe(2);
    expect(a1.closed).toEqual([4403]);
    expect(b.closed).toEqual([]);
  });
});

describe('Wiederherstellungsschlüssel auf dem Server', () => {
  it('neu verpacken ersetzt die Zeile; ohne Schlüssel 404; Öffentliches und Privates bleiben', async () => {
    const before = await getAccountKeys(t.db, 'alice');
    await rewrapRecovery(t.db, 'alice', 'bmV1');
    const after = await getAccountKeys(t.db, 'alice');
    expect(after?.wrappedAmkRecovery).toBe('bmV1');
    expect(after?.wrappedAmkRecovery).not.toBe(before?.wrappedAmkRecovery);
    expect(after?.publicKey).toBe(before?.publicKey);
    expect(after?.encPrivateKey).toBe(before?.encPrivateKey);
    t.raw.exec("DELETE FROM account_keys WHERE user_id = 'alice'");
    expect(await status(rewrapRecovery(t.db, 'alice', 'bmV1'))).toBe(404);
    expect(await status(rewrapRecovery(t.db, 'bob', 'ungültig!'))).toBe(400);
  });
});

describe('Speicherzähler (Durable Object)', () => {
  const data = (n: number) => new Uint8Array(n).fill(1);

  it('zählt Bytes beim Anhängen und Verdichten, auch für Bereiche von vor dem Zähler', () => {
    const sql = memorySql();
    const s = new SpaceStore(sql);
    s.append('doc1', data(100));
    s.append('doc1', data(50));
    s.append('doc2', data(10));
    // Erste Abfrage rechnet den Zähler einmal aus dem Log.
    expect(s.usage()).toEqual({ bytes: 100 + 50 + 10 + 4 * 3, rows: 3 });
    s.append('doc2', data(5));
    expect(s.usage().bytes).toBe(100 + 50 + 10 + 5 + 4 * 4);
    // doc1 auf einen Schnappschuss von 30 Bytes verdichten (Zeilen 1 und 2 fallen weg).
    s.compact('doc1', 2, data(30));
    expect(s.usage()).toEqual({ bytes: 10 + 5 + 30 + 4 * 3, rows: 3 });
    // Neu geöffnet (Ruhen des Objekts): derselbe Stand.
    expect(new SpaceStore(sql).usage()).toEqual({ bytes: 10 + 5 + 30 + 4 * 3, rows: 3 });
  });

  it('Zähler und echte Summe stimmen nach vielen Schreibvorgängen überein', () => {
    const s = new SpaceStore(memorySql());
    s.usage();
    for (let i = 0; i < 20; i++) s.append(`d${i % 3}`, data(i + 1));
    s.compact('d0', 20, data(7));
    const counted = s.usage().bytes;
    // Gegenprobe: Zähler verwerfen und neu aus dem Log rechnen.
    const fresh = new SpaceStore(memorySql());
    for (const u of s.list(0, 500).updates) fresh.append(u.docId, u.data);
    expect(counted).toBe(fresh.usage().bytes);
  });

  it('leerer Bereich: 0', () => {
    expect(new SpaceStore(memorySql()).usage()).toEqual({ bytes: 0, rows: 0 });
  });
});
