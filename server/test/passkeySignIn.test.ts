import { betterAuth } from 'better-auth';
import { beforeEach, describe, expect, it } from 'vitest';
import { authOptions, passkeyConfig, PROD_ORIGIN } from '../src/auth';
import type { Env } from '../src/env';
import { rateLimit } from '../src/pairing';
import { passkeyLimit } from '../src/passkeyLimit';
import { deleteAccountData } from '../src/spaces';
import { addUser, status, testDb } from './testDb';

const SECRET = 'x'.repeat(40);
const env = { BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: PROD_ORIGIN, DB: {} as D1Database } as Env;

let t: ReturnType<typeof testDb>;
let auth: ReturnType<typeof betterAuth>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob']) addUser(t.raw, u);
  // Echtes Better Auth mit den echten Migrationen (SQLite im Speicher statt D1).
  auth = betterAuth({ ...authOptions(env), database: t.raw } as never);
});

const req = (path: string, init: RequestInit = {}) => new Request(`${PROD_ORIGIN}/api/auth/passkey/${path}`, { ...init, headers: { Origin: PROD_ORIGIN, ...(init.headers ?? {}) } });

/** Cookie einer frischen Sitzung des Kontos (wie es Better Auth nach der Anmeldung setzt). */
async function sessionCookie(userId: string): Promise<string> {
  const ctx = await auth.$context;
  const s = await ctx.internalAdapter.createSession(userId);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(s.token))).toString('base64');
  return `${ctx.authCookies.sessionToken.name}=${encodeURIComponent(`${s.token}.${sig}`)}`;
}

const addPasskeyRow = (id: string, userId: string) =>
  t.raw.prepare('INSERT INTO passkey (id, name, publicKey, userId, credentialID, counter, deviceType, backedUp, transports, createdAt) VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?, 0)').run(id, 'Gerät', 'PK', userId, `cred-${id}`, 'singleDevice', '');

describe('Passkey-Anmeldung: Konfiguration', () => {
  it('rpID und Ursprung aus BETTER_AUTH_URL, ohne Angabe die Produktion', () => {
    expect(passkeyConfig({ BETTER_AUTH_URL: PROD_ORIGIN })).toEqual({ rpID: 'notes.maltee.dev', origin: [PROD_ORIGIN] });
    expect(passkeyConfig({ BETTER_AUTH_URL: 'http://localhost:5190' })).toEqual({ rpID: 'localhost', origin: ['http://localhost:5190'] });
    expect(passkeyConfig({})).toEqual({ rpID: 'notes.maltee.dev', origin: [PROD_ORIGIN] });
    expect(passkeyConfig({ BETTER_AUTH_URL: 'kaputt' }).rpID).toBe('notes.maltee.dev');
  });
});

describe('Passkey-Routen', () => {
  it('Routen sind da, die eigenen /api/passkeys-Pfade liegen nicht darunter', async () => {
    const api = auth.api as unknown as Record<string, unknown>;
    for (const n of ['generatePasskeyRegistrationOptions', 'verifyPasskeyRegistration', 'generatePasskeyAuthenticationOptions', 'verifyPasskeyAuthentication', 'listPasskeys', 'deletePasskey', 'updatePasskey']) expect(typeof api[n]).toBe('function');
    expect((await auth.handler(req('gibt-es-nicht'))).status).toBe(404);
  });

  it('Anmelde-Challenge ohne Sitzung: rpID, Gerätesperre erforderlich', async () => {
    const res = await auth.handler(req('generate-authenticate-options'));
    expect(res.status).toBe(200);
    const o = (await res.json()) as { rpId: string; userVerification: string; challenge: string };
    expect(o.rpId).toBe('notes.maltee.dev');
    expect(o.userVerification).toBe('required');
    expect(o.challenge.length).toBeGreaterThan(20);
  });

  it('Registrieren verlangt eine Sitzung (Optionen und Prüfung)', async () => {
    expect((await auth.handler(req('generate-register-options'))).status).toBe(401);
    const post = (path: string, body: unknown) => auth.handler(req(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    expect((await post('verify-registration', { response: {} })).status).toBe(401);
    for (const p of ['list-user-passkeys']) expect((await auth.handler(req(p))).status).toBe(401);
    expect((await post('delete-passkey', { id: 'x' })).status).toBe(401);
  });

  it('Registrieren mit Sitzung: Optionen mit rpID und Gerätesperre, erkennbarer Passkey', async () => {
    const res = await auth.handler(req('generate-register-options', { headers: { Cookie: await sessionCookie('alice') } }));
    expect(res.status).toBe(200);
    const o = (await res.json()) as { rp: { id: string; name: string }; authenticatorSelection: { userVerification: string; residentKey: string } };
    expect(o.rp).toEqual({ id: 'notes.maltee.dev', name: 'Mitschrift' });
    expect(o.authenticatorSelection).toMatchObject({ userVerification: 'required', residentKey: 'required' });
  });

  it('Löschen und Umbenennen nur für eigene Passkeys', async () => {
    addPasskeyRow('pa', 'alice');
    const bob = await sessionCookie('bob');
    const post = (path: string, body: unknown, cookie: string) => auth.handler(req(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) }));
    expect((await post('delete-passkey', { id: 'pa' }, bob)).status).toBe(401);
    expect((await post('update-passkey', { id: 'pa', name: 'x' }, bob)).status).toBe(401);
    expect(t.raw.prepare('SELECT COUNT(*) n FROM passkey').get()).toEqual({ n: 1 });
    // Bob sieht Alices Passkey nicht in seiner Liste.
    const list = (await (await auth.handler(req('list-user-passkeys', { headers: { Cookie: bob } }))).json()) as unknown[];
    expect(list).toHaveLength(0);
    expect((await post('delete-passkey', { id: 'pa' }, await sessionCookie('alice'))).status).toBe(200);
    expect(t.raw.prepare('SELECT COUNT(*) n FROM passkey').get()).toEqual({ n: 0 });
  });

  it('Anmelden mit unbekanntem Passkey scheitert (keine Sitzung), auch ohne gültige Challenge', async () => {
    const post = (body: unknown) => auth.handler(req('verify-authentication', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    const res = await post({ response: { id: 'nix', response: {} } });
    expect(res.status).toBe(400);
    expect(res.headers.get('set-auth-token')).toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});

describe('Mengenbegrenzung der Passkey-Anmeldung', () => {
  it('nur die zwei offenen Endpunkte sind begrenzt', () => {
    const r = (method: string, p: string) => new Request(`${PROD_ORIGIN}${p}`, { method });
    expect(passkeyLimit(r('GET', '/api/auth/passkey/generate-authenticate-options'))?.key).toBe('passkey-opts');
    expect(passkeyLimit(r('POST', '/api/auth/passkey/verify-authentication'))?.key).toBe('passkey-verify');
    expect(passkeyLimit(r('GET', '/api/auth/passkey/list-user-passkeys'))).toBeNull();
    expect(passkeyLimit(r('POST', '/api/auth/passkey/verify-registration'))).toBeNull();
    expect(passkeyLimit(r('POST', '/api/auth/passkey/generate-authenticate-options'))).toBeNull();
    expect(passkeyLimit(r('GET', '/api/passkeys'))).toBeNull();
  });

  it('je IP: nach dem Limit 429', async () => {
    const lim = passkeyLimit(new Request(`${PROD_ORIGIN}/api/auth/passkey/generate-authenticate-options`))!;
    for (let i = 0; i < lim.max; i++) await rateLimit(t.db, `${lim.key}:1.2.3.4`, lim.max, lim.windowMs, 1000);
    expect(await status(rateLimit(t.db, `${lim.key}:1.2.3.4`, lim.max, lim.windowMs, 1000))).toBe(429);
    expect(await status(rateLimit(t.db, `${lim.key}:5.6.7.8`, lim.max, lim.windowMs, 1000))).toBe(0);
  });
});

describe('Konto löschen', () => {
  it('entfernt die Anmelde-Passkeys, fremde bleiben', async () => {
    addPasskeyRow('pa', 'alice');
    addPasskeyRow('pb', 'bob');
    await deleteAccountData(t.db, 'alice', 'alice@example.com');
    expect(t.raw.prepare('SELECT userId FROM passkey').all()).toEqual([{ userId: 'bob' }]);
  });
});
