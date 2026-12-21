import { beforeEach, describe, expect, it } from 'vitest';
import { authOptions, guardCustomRoute, PROD_ORIGIN } from '../src/auth';
import { deleteAccountData } from '../src/spaces';
import { claimGrant } from '../src/unlock';
import { approvePairing, claimPairing, createPairing, scanPairing } from '../src/pairing';
import type { Env } from '../src/env';
import { addUser, testDb } from './testDb';

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
});

describe('Anmeldung über Anbieter', () => {
  const opts = authOptions({ BETTER_AUTH_SECRET: 'x'.repeat(40), BETTER_AUTH_URL: 'https://notes.maltee.dev', DB: {} as D1Database } as Env);
  it('keine vertrauten Anbieter: Verknüpfen nur mit vom Anbieter bestätigter Adresse', () => {
    expect(opts.account.accountLinking.trustedProviders).toEqual([]);
  });
  it('Token des Anbieters werden beim Anlegen und Aktualisieren der Verknüpfung verworfen', async () => {
    const create = opts.databaseHooks.account.create.before as (a: unknown) => Promise<{ data: Record<string, unknown> }>;
    const update = opts.databaseHooks.account.update.before as (a: unknown) => Promise<{ data: Record<string, unknown> }>;
    const gone = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null };
    expect((await create({ accessToken: 'a', refreshToken: 'r', idToken: 'i' })).data).toEqual(gone);
    expect((await update({ accessToken: 'a' })).data).toEqual(gone);
  });
  it('neue Konten nur mit bestätigter Adresse', async () => {
    const before = opts.databaseHooks.user.create.before as (u: { emailVerified?: boolean }) => Promise<unknown>;
    expect(await before({ emailVerified: false })).toBe(false);
    expect(await before({})).toBe(false);
    expect(await before({ emailVerified: true })).toBeUndefined();
  });
});

describe('Eigene Routen: Ursprung und Inhaltstyp', () => {
  const env = {} as Env;
  const mk = (method: string, headers: Record<string, string>, body?: string, path = '/api/unlock') => new Request(`${PROD_ORIGIN}${path}`, { method, headers, body });
  const json = { 'Content-Type': 'application/json' };
  it('mit Cookie muss der Origin bekannt sein', async () => {
    expect((await guardCustomRoute(mk('POST', { ...json, Cookie: 'a=b' }, '{}'), env))?.status).toBe(403);
    expect((await guardCustomRoute(mk('POST', { ...json, Cookie: 'a=b', Origin: 'https://evil.example' }, '{}'), env))?.status).toBe(403);
    expect(await guardCustomRoute(mk('POST', { ...json, Cookie: 'a=b', Origin: PROD_ORIGIN }, '{}'), env)).toBeNull();
  });
  it('Bearer ohne Cookie braucht keinen Origin; GET und Webhook sind frei', async () => {
    expect(await guardCustomRoute(mk('POST', { ...json, Authorization: 'Bearer x' }, '{}'), env)).toBeNull();
    expect(await guardCustomRoute(mk('GET', { Cookie: 'a=b' }), env)).toBeNull();
    expect(await guardCustomRoute(mk('POST', { 'Content-Type': 'text/plain' }, 'raw', '/api/billing/webhook/polar'), env)).toBeNull();
  });
  it('Inhalt nur als JSON', async () => {
    expect((await guardCustomRoute(mk('POST', { 'Content-Type': 'text/plain' }, '{}'), env))?.status).toBe(415);
    expect((await guardCustomRoute(mk('POST', {}, '{}'), env))?.status).toBe(415);
    expect(await guardCustomRoute(mk('DELETE', { Cookie: 'a=b', Origin: PROD_ORIGIN }), env)).toBeNull();
  });
});

describe('Eigene Routen: leerer POST ohne Content-Type (Sync-Ticket)', () => {
  // Cloudflare liefert bei `Content-Length: 0` einen leeren Stream statt `null`.
  const stream = (...chunks: string[]) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const x of chunks) c.enqueue(new TextEncoder().encode(x));
        c.close();
      },
    });
  const mk = (body: ReadableStream | undefined) =>
    new Request(`${PROD_ORIGIN}/api/user/ticket`, { method: 'POST', headers: { Cookie: 'a=b', Origin: PROD_ORIGIN }, body, duplex: 'half' } as RequestInit);
  it('ohne Inhalt geht durch, ob als null oder als leerer Stream', async () => {
    expect(await guardCustomRoute(mk(undefined), {} as Env)).toBeNull();
    const req = mk(stream());
    expect(req.body).not.toBeNull();
    expect(await guardCustomRoute(req, {} as Env)).toBeNull();
    expect(await req.text()).toBe('');
  });
  it('mit Inhalt ohne Content-Type bleibt 415, auch nach einem leeren ersten Block', async () => {
    expect((await guardCustomRoute(mk(stream('{}')), {} as Env))?.status).toBe(415);
    expect((await guardCustomRoute(mk(stream('', '{}')), {} as Env))?.status).toBe(415);
  });
});

describe('Abholen: das Siegel geht nicht verloren', () => {
  it('Kopplung: genau einmal, mit Siegel; danach ist es gelöscht', async () => {
    addUser(t.raw, 'alice');
    const p = await createPairing(t.db, { publicKey: 'A'.repeat(43) }, 1000);
    await scanPairing(t.db, p.requestId, 'alice', 'B'.repeat(43), 1100);
    await approvePairing(t.db, p.requestId, 'alice', 'SEALED', 1200);
    const [a, b] = await Promise.all([claimPairing(t.db, p.requestId, p.pollSecret, 1300), claimPairing(t.db, p.requestId, p.pollSecret, 1300)]);
    expect([a, b].filter(Boolean)).toEqual([{ userId: 'alice', sealedAmk: 'SEALED' }]);
    expect((t.raw.prepare('SELECT sealed_amk s FROM pairing').get() as { s: string | null }).s).toBeNull();
  });
  it('Entsperren: claimGrant liest das Siegel aus der Zeile des Abholens', async () => {
    addUser(t.raw, 'alice');
    const { hashToken } = await import('../src/spaces');
    const secret = 'S'.repeat(43);
    t.raw
      .prepare("INSERT INTO device_grant (id, user_id, kind, status, poll_hash, sealed_amk, created_at, expires_at) VALUES ('g1xxxxxxxxxxxxxxxx','alice','offer','approved',?,'SEALED',0,?)")
      .run(await hashToken(secret), Date.now() + 60_000);
    expect(await claimGrant(t.db, 'g1xxxxxxxxxxxxxxxx', secret, 'offer')).toEqual({ userId: 'alice', sealedAmk: 'SEALED' });
    expect(await claimGrant(t.db, 'g1xxxxxxxxxxxxxxxx', secret, 'offer')).toBeNull();
    expect((t.raw.prepare('SELECT sealed_amk s FROM device_grant').get() as { s: string | null }).s).toBeNull();
  });
});

describe('Konto löschen: genaue Kennungen statt Teilstrings', () => {
  it('Codes und Zähler anderer Adressen, die diese enthalten, bleiben', async () => {
    addUser(t.raw, 'a');
    const ins = t.raw.prepare("INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?, ?, 'v', 0, 0, 0)");
    const ids = ['sign-in-otp-a@example.com', 'sign-in-otp-xa@example.com', 'change-email-otp-a:neu@example.com', 'change-email-otp-ab:neu@example.com'];
    ids.forEach((i, n) => ins.run(String(n), i));
    const rl = t.raw.prepare('INSERT INTO rate_limit (key, window_start, count) VALUES (?, 0, 1)');
    for (const k of ['otp-mail:a@example.com', 'otp-mail:xa@example.com', 'otpv-pair:a@example.com|1.1.1.1', 'otpv-pair:xa@example.com|1.1.1.1', 'otp-pair:a@example.com|1.1.1.1', 'otp-pair:xa@example.com|1.1.1.1', 'otp-cool:a@example.com|1.1.1.1', 'otp-cool:xa@example.com|1.1.1.1', 'app-login-approve:a', 'app-login-approve:ab', 'unlock:a', 'unlock:ab']) rl.run(k);
    await deleteAccountData(t.db, 'a', 'a@example.com');
    expect((t.raw.prepare('SELECT identifier i FROM verification ORDER BY i').all() as { i: string }[]).map((r) => r.i)).toEqual(['change-email-otp-ab:neu@example.com', 'sign-in-otp-xa@example.com']);
    expect((t.raw.prepare('SELECT key k FROM rate_limit ORDER BY k').all() as { k: string }[]).map((r) => r.k)).toEqual(['app-login-approve:ab', 'otp-cool:xa@example.com|1.1.1.1', 'otp-mail:xa@example.com', 'otp-pair:xa@example.com|1.1.1.1', 'otpv-pair:xa@example.com|1.1.1.1', 'unlock:ab']);
  });
});
