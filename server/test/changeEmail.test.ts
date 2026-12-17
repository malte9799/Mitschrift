import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betterAuth } from 'better-auth';
import { authOptions } from '../src/auth';
import type { Env } from '../src/env';

/** Better Auth gegen SQLite im Speicher; die Codes landen (ohne RESEND_API_KEY) im Log. */
let raw: DatabaseSync;
let logs: string[];
const env = { BETTER_AUTH_SECRET: 'x'.repeat(40), BETTER_AUTH_URL: 'http://localhost:8788', ALLOW_LOCAL_ORIGINS: '1' } as Env;

function makeAuth() {
  const opts = authOptions({ ...env, DB: {} as D1Database });
  return betterAuth({ ...opts, database: raw });
}
const lastCode = (to: string) => {
  const line = [...logs].reverse().find((l) => l.includes(to));
  return /: (\d{6})$/.exec(line ?? '')?.[1] ?? '';
};

beforeEach(() => {
  raw = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, '../migrations');
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), 'utf8'));
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logs.push(a.join(' ')));
});
afterEach(() => vi.restoreAllMocks());

describe('E-Mail-Adresse ändern (Code an die neue Adresse)', () => {
  it('Anmelden, Änderung anfordern, mit dem Code an die neue Adresse bestätigen', async () => {
    const auth = makeAuth();
    await auth.api.sendVerificationOTP({ body: { email: 'alt@example.com', type: 'sign-in' } });
    const signIn = await auth.api.signInEmailOTP({ body: { email: 'alt@example.com', otp: lastCode('alt@example.com') }, returnHeaders: true });
    const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const headers = new Headers({ cookie });

    await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'neu@example.com' } });
    const code = lastCode('neu@example.com');
    expect(code).toMatch(/^\d{6}$/);
    // Falscher Code ändert nichts.
    await expect(auth.api.changeEmailEmailOTP({ headers, body: { newEmail: 'neu@example.com', otp: code === '000000' ? '111111' : '000000' } })).rejects.toThrow();
    expect((raw.prepare('SELECT email FROM "user"').get() as { email: string }).email).toBe('alt@example.com');

    await auth.api.changeEmailEmailOTP({ headers, body: { newEmail: 'neu@example.com', otp: code } });
    expect((raw.prepare('SELECT email FROM "user"').all() as { email: string }[]).map((r) => r.email)).toEqual(['neu@example.com']);
    // Ein zweiter Versuch scheitert (die Adresse ist schon die neue).
    await expect(auth.api.changeEmailEmailOTP({ headers, body: { newEmail: 'neu@example.com', otp: code } })).rejects.toThrow();
  });

  it('ohne Anmeldung geht nichts; eine vergebene Adresse verrät sich nicht und bekommt keinen Code', async () => {
    const auth = makeAuth();
    await expect(auth.api.requestEmailChangeEmailOTP({ headers: new Headers(), body: { newEmail: 'x@example.com' } })).rejects.toThrow();
    for (const mail of ['a@example.com', 'b@example.com']) {
      await auth.api.sendVerificationOTP({ body: { email: mail, type: 'sign-in' } });
    }
    const si = await auth.api.signInEmailOTP({ body: { email: 'a@example.com', otp: lastCode('a@example.com') }, returnHeaders: true });
    await auth.api.signInEmailOTP({ body: { email: 'b@example.com', otp: lastCode('b@example.com') } });
    const headers = new Headers({ cookie: si.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') });
    logs.length = 0;
    const r = await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'b@example.com' } });
    expect(r.success).toBe(true);
    expect(logs.filter((l) => l.includes('b@example.com'))).toEqual([]);
  });
});
