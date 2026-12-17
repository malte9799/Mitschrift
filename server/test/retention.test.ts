import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BILLING_EVENT_KEEP_MS, RETENTION_MS, SPACE_BATCH, runRetention, summaryLine } from '../src/retention';
import { RATE_LIMIT_KEEP_MS } from '../src/pairing';
import { deletionWarningMail } from '../src/mail';
import { addUser, testDb } from './testDb';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const KEY = 'Q'.repeat(43);

let t: ReturnType<typeof testDb>;
let wiped: string[];
let warned: [string, number][];
const deps = () => ({
  wipeSpace: async (id: string) => void wiped.push(id),
  warn: async (to: string, at: number) => void warned.push([to, at]),
});
const run = (now = NOW) => runRetention(t.db, deps(), now);
const count = (table: string) => (t.raw.prepare(`SELECT count(*) n FROM ${table}`).get() as { n: number }).n;

const setSub = (user: string, status: string, o: { periodEnd?: number | null; endedAt?: number | null; provider?: string } = {}) => {
  t.raw.prepare('DELETE FROM subscription WHERE user_id = ?').run(user);
  t.raw
    .prepare('INSERT INTO subscription (user_id, provider, plan, status, current_period_end, cancel_at_period_end, ended_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, 0)')
    .run(user, o.provider ?? 'stripe', 'monthly', status, o.periodEnd ?? null, o.endedAt ?? null);
};
let n = 0;
/** Bereich direkt anlegen (createSpace verlangt ein Abo, hier wird der Zustand des Abos frei gesetzt). */
const newSpace = async (owner: string) => {
  const id = `space-${++n}`;
  t.raw.prepare('INSERT INTO space (id, owner_id, created_at) VALUES (?, ?, 0)').run(id, owner);
  t.raw.prepare("INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', 0)").run(id, owner);
  t.raw.prepare('INSERT INTO space_key (space_id, user_id, version, wrapped_key, created_at) VALUES (?, ?, 1, ?, 0)').run(id, owner, KEY);
  return id;
};
const hasSpace = (id: string) => (t.raw.prepare('SELECT count(*) n FROM space WHERE id = ?').get(id) as { n: number }).n === 1;

beforeEach(() => {
  t = testDb();
  wiped = [];
  warned = [];
  for (const u of ['owner', 'other', 'member']) addUser(t.raw, u);
});

describe('Bereiche nach Abo-Ende', () => {
  it('89 Tage bleibt, 91 Tage wird gelöscht (Durable Object, Mitglieder, Schlüssel, Einladungen)', async () => {
    const young = await newSpace('owner');
    const old = await newSpace('other');
    setSub('owner', 'ended', { endedAt: NOW - 89 * DAY });
    setSub('other', 'ended', { endedAt: NOW - 91 * DAY });
    t.raw.prepare("INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, 'member', 'editor', 0)").run(old);
    t.raw.prepare("INSERT INTO space_invite (token_hash, space_id, role, created_by, expires_at) VALUES ('h', ?, 'editor', 'other', ?)").run(old, NOW + DAY);
    const s = await run();
    expect(s.spacesDeleted).toBe(1);
    expect(hasSpace(young)).toBe(true);
    expect(hasSpace(old)).toBe(false);
    expect(wiped).toEqual([old]);
    for (const tb of ['space_member', 'space_key', 'space_invite']) expect(t.raw.prepare(`SELECT count(*) n FROM ${tb} WHERE space_id = ?`).get(old)).toEqual({ n: 0 });
    // Das Konto selbst bleibt (nur die Bereiche gehen).
    expect(count('"user"')).toBe(3);
  });

  it('genau 90 Tage: noch nicht', async () => {
    const id = await newSpace('owner');
    setSub('owner', 'ended', { endedAt: NOW - RETENTION_MS });
    await run();
    expect(hasSpace(id)).toBe(true);
    await run(NOW + 1);
    expect(hasSpace(id)).toBe(false);
  });

  it('gekündigt: zählt ab Ende der bezahlten Laufzeit; Restlaufzeit schützt', async () => {
    const a = await newSpace('owner');
    const b = await newSpace('other');
    setSub('owner', 'canceled', { periodEnd: NOW - 100 * DAY });
    setSub('other', 'canceled', { periodEnd: NOW + 5 * DAY });
    await run();
    expect(hasSpace(a)).toBe(false);
    expect(hasSpace(b)).toBe(true);
  });

  it('Zahlungsverzug seit über 90 Tagen wird gelöscht', async () => {
    const id = await newSpace('owner');
    setSub('owner', 'past_due', { periodEnd: NOW - 120 * DAY });
    await run();
    expect(hasSpace(id)).toBe(false);
  });

  it('wieder abonniert: bleibt, auch mit altem ended_at', async () => {
    const id = await newSpace('owner');
    setSub('owner', 'active', { endedAt: NOW - 200 * DAY });
    await run();
    expect(hasSpace(id)).toBe(true);
    setSub('owner', 'trialing', { periodEnd: NOW + DAY, endedAt: NOW - 200 * DAY });
    await run();
    expect(hasSpace(id)).toBe(true);
    expect(wiped).toEqual([]);
  });

  it('Beta-Zugang läuft nie ab; Bereiche ohne Abo-Zeile bleiben', async () => {
    const a = await newSpace('owner');
    const b = await newSpace('other');
    setSub('owner', 'active', { provider: 'beta' });
    await run(NOW + 3000 * DAY);
    expect(hasSpace(a)).toBe(true);
    expect(hasSpace(b)).toBe(true);
  });

  it('Mitglieder: ihre anderen (entitled) Bereiche bleiben unberührt', async () => {
    const dead = await newSpace('owner');
    const mine = await newSpace('member');
    const shared = await newSpace('other');
    setSub('owner', 'ended', { endedAt: NOW - 95 * DAY });
    setSub('member', 'active');
    setSub('other', 'active');
    t.raw.prepare("INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, 'member', 'editor', 0)").run(shared);
    t.raw.prepare("INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, 'member', 'viewer', 0)").run(dead);
    await run();
    expect(hasSpace(dead)).toBe(false);
    expect(hasSpace(mine)).toBe(true);
    expect(hasSpace(shared)).toBe(true);
    expect(t.raw.prepare("SELECT count(*) n FROM space_member WHERE user_id = 'member'").get()).toEqual({ n: 2 });
  });

  it('Portion: höchstens SPACE_BATCH je Lauf, der Rest am nächsten; zweiter Lauf danach löscht nichts', async () => {
    const ids: string[] = [];
    for (let i = 0; i < SPACE_BATCH + 3; i++) ids.push(await newSpace('owner'));
    setSub('owner', 'ended', { endedAt: NOW - 100 * DAY });
    expect((await run()).spacesDeleted).toBe(SPACE_BATCH);
    expect(ids.filter(hasSpace)).toHaveLength(3);
    expect((await run(NOW + DAY)).spacesDeleted).toBe(3);
    expect(ids.filter(hasSpace)).toHaveLength(0);
    const again = await run(NOW + 2 * DAY);
    expect(again.spacesDeleted).toBe(0);
    expect(wiped).toHaveLength(SPACE_BATCH + 3);
  });

  it('Fehler im Durable Object: Bereich bleibt, die anderen werden gelöscht', async () => {
    const a = await newSpace('owner');
    const b = await newSpace('other');
    setSub('owner', 'ended', { endedAt: NOW - 100 * DAY });
    setSub('other', 'ended', { endedAt: NOW - 100 * DAY });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = await runRetention(t.db, { wipeSpace: async (id) => { if (id === a) throw new Error('boom'); } }, NOW);
    expect(s).toMatchObject({ spacesDeleted: 1, spacesFailed: 1 });
    expect(hasSpace(a)).toBe(true);
    expect(hasSpace(b)).toBe(false);
  });
});

describe('Abgelaufene Zeilen', () => {
  const iso = (ms: number) => new Date(ms).toISOString();

  it('verification und session (ISO-Text und Zahl), nur Abgelaufenes', async () => {
    const v = t.raw.prepare('INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, 0)');
    v.run('v-old', 'sign-in-otp-a@example.com', 'x', iso(NOW - 1000));
    v.run('v-new', 'sign-in-otp-b@example.com', 'x', iso(NOW + 1000));
    v.run('v-old-num', 'sign-in-otp-c@example.com', 'x', NOW - 1000);
    v.run('v-new-num', 'sign-in-otp-d@example.com', 'x', NOW + 1000);
    const se = t.raw.prepare("INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, 0, 0, 'owner')");
    se.run('s-old', iso(NOW - 1000), 't1');
    se.run('s-new', iso(NOW + 1000), 't2');
    se.run('s-old-num', NOW - 1000, 't3');
    const s = await run();
    expect(s.rows).toMatchObject({ verification: 2, session: 2 });
    expect((t.raw.prepare('SELECT id FROM verification ORDER BY id').all() as { id: string }[]).map((r) => r.id)).toEqual(['v-new', 'v-new-num']);
    expect((t.raw.prepare('SELECT id FROM session').all() as { id: string }[]).map((r) => r.id)).toEqual(['s-new']);
  });

  it('pairing, device_grant, ws_ticket, rate_limit, billing_event', async () => {
    const p = t.raw.prepare("INSERT INTO pairing (id, poll_hash, device_key, created_at, expires_at) VALUES (?, 'h', 'k', 0, ?)");
    p.run('p-old', NOW - 2 * 60 * 60 * 1000);
    p.run('p-fresh', NOW - 60 * 1000);
    const g = t.raw.prepare("INSERT INTO device_grant (id, kind, user_id, created_at, expires_at) VALUES (?, 'request', 'owner', 0, ?)");
    g.run('g-old', NOW - 2 * 60 * 60 * 1000);
    g.run('g-fresh', NOW + 1000);
    const w = t.raw.prepare("INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, 's', 'owner', ?)");
    w.run('w-old', NOW - 1);
    w.run('w-new', NOW + 1000);
    const r = t.raw.prepare('INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1)');
    r.run('otp-ip:1.2.3.4', NOW - RATE_LIMIT_KEEP_MS - 1);
    r.run('otp-ip:5.6.7.8', NOW - RATE_LIMIT_KEEP_MS + 1000);
    const b = t.raw.prepare("INSERT INTO billing_event (id, provider, received_at) VALUES (?, 'x', ?)");
    b.run('e-old', NOW - BILLING_EVENT_KEEP_MS - 1);
    b.run('e-new', NOW - BILLING_EVENT_KEEP_MS + 1000);
    const s = await run();
    expect(s.rows).toMatchObject({ pairing: 1, device_grant: 1, ws_ticket: 1, rate_limit: 1, billing_event: 1 });
    expect(t.raw.prepare('SELECT id FROM pairing').all()).toEqual([{ id: 'p-fresh' }]);
    expect(t.raw.prepare('SELECT id FROM device_grant').all()).toEqual([{ id: 'g-fresh' }]);
    expect(t.raw.prepare('SELECT token_hash FROM ws_ticket').all()).toEqual([{ token_hash: 'w-new' }]);
    expect(t.raw.prepare('SELECT key FROM rate_limit').all()).toEqual([{ key: 'otp-ip:5.6.7.8' }]);
    expect(t.raw.prepare('SELECT id FROM billing_event').all()).toEqual([{ id: 'e-new' }]);
  });

  it('Einladungen: abgelaufene weg, gültige und die eines wartenden Mitglieds bleiben', async () => {
    const id = await newSpace('owner');
    const inv = t.raw.prepare("INSERT INTO space_invite (token_hash, space_id, role, created_by, expires_at, used_by) VALUES (?, ?, 'editor', 'owner', ?, ?)");
    inv.run('expired', id, NOW - 1, null);
    inv.run('expired-used', id, NOW - 1, 'member');
    inv.run('valid', id, NOW + DAY, null);
    inv.run('expired-pending', id, NOW - 1, 'other');
    t.raw.prepare("INSERT INTO space_member (space_id, user_id, role, created_at, status, invite_hash) VALUES (?, 'other', 'editor', 0, 'pending_key', 'expired-pending')").run(id);
    await run();
    expect((t.raw.prepare('SELECT token_hash h FROM space_invite ORDER BY 1').all() as { h: string }[]).map((r) => r.h)).toEqual(['expired-pending', 'valid']);
  });

  it('zweiter Lauf mit gleicher Zeit löscht nichts mehr', async () => {
    t.raw.prepare("INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES ('w', 's', 'owner', ?)").run(NOW - 1);
    t.raw.prepare('INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, 0)').run('v', 'x', 'y', iso(NOW - 1));
    expect((await run()).rows).toMatchObject({ ws_ticket: 1, verification: 1 });
    const again = await run();
    expect(Object.values(again.rows).every((n) => n === 0)).toBe(true);
    expect(again.spacesDeleted).toBe(0);
    expect(summaryLine(again)).not.toMatch(/@|owner/);
  });
});

describe('Warnung 14 Tage vor der Löschung', () => {
  it('ab 76 Tagen genau einmal, nicht für Aktive, nicht ohne Bereiche', async () => {
    await newSpace('owner');
    await newSpace('other');
    setSub('owner', 'ended', { endedAt: NOW - 77 * DAY });
    setSub('other', 'ended', { endedAt: NOW - 70 * DAY });
    await newSpace('member');
    setSub('member', 'active');
    expect((await run()).warningsSent).toBe(1);
    expect(warned).toEqual([['owner@example.com', NOW - 77 * DAY + RETENTION_MS]]);
    expect((await run(NOW + DAY)).warningsSent).toBe(0);
    // Zwei Tage später kommt auch der zweite in die Frist.
    expect((await run(NOW + 7 * DAY)).warningsSent).toBe(1);
    expect(warned.map((w) => w[0])).toEqual(['owner@example.com', 'other@example.com']);
  });

  it('Fehler beim Senden: am nächsten Tag noch einmal; neues Abo-Ende: neue Warnung', async () => {
    await newSpace('owner');
    setSub('owner', 'ended', { endedAt: NOW - 80 * DAY });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = await runRetention(t.db, { wipeSpace: async () => undefined, warn: async () => { throw new Error('mail'); } }, NOW);
    expect(s).toMatchObject({ warningsSent: 0, warningsFailed: 1 });
    expect((await run(NOW + DAY)).warningsSent).toBe(1);
    expect((await run(NOW + 2 * DAY)).warningsSent).toBe(0);
    t.raw.prepare("UPDATE subscription SET ended_at = ? WHERE user_id = 'owner'").run(NOW + 100 * DAY - 80 * DAY);
    expect((await run(NOW + 100 * DAY)).warningsSent).toBe(1);
  });

  it('Text nennt das Datum', () => {
    expect(deletionWarningMail(Date.UTC(2027, 0, 15, 12)).text).toContain('15. Januar 2027');
  });
});
