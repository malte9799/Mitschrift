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

/** Schritt 1 des Wechsels: Code an die AKTUELLE Adresse (Bestätigung, dass die Person das Postfach hat). */
async function currentCode(auth: ReturnType<typeof makeAuth>, current: string) {
  await auth.api.sendVerificationOTP({ body: { email: current, type: 'email-verification' } });
  return lastCode(current);
}

describe('E-Mail-Adresse ändern (Code an die aktuelle, dann an die neue Adresse)', () => {
  it('Anmelden, Änderung anfordern, mit dem Code an die neue Adresse bestätigen', async () => {
    const auth = makeAuth();
    await auth.api.sendVerificationOTP({ body: { email: 'alt@example.com', type: 'sign-in' } });
    const signIn = await auth.api.signInEmailOTP({ body: { email: 'alt@example.com', otp: lastCode('alt@example.com') }, returnHeaders: true });
    const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const headers = new Headers({ cookie });

    const proof = await currentCode(auth, 'alt@example.com');
    expect(proof).toMatch(/^\d{6}$/);
    await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'neu@example.com', otp: proof } });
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
    const r = await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'b@example.com', otp: await currentCode(auth, 'a@example.com') } });
    expect(r.success).toBe(true);
    expect(logs.filter((l) => l.includes('b@example.com'))).toEqual([]);
  });

  it('nach dem Wechsel sind die anderen Sitzungen beendet, die aktuelle bleibt', async () => {
    const auth = makeAuth();
    const login = async () => {
      await auth.api.sendVerificationOTP({ body: { email: 'alt@example.com', type: 'sign-in' } });
      const r = await auth.api.signInEmailOTP({ body: { email: 'alt@example.com', otp: lastCode('alt@example.com') }, returnHeaders: true });
      return new Headers({ cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') });
    };
    const mine = await login();
    await login();
    expect(raw.prepare('SELECT COUNT(*) n FROM session').get()).toEqual({ n: 2 });
    await auth.api.requestEmailChangeEmailOTP({ headers: mine, body: { newEmail: 'neu@example.com', otp: await currentCode(auth, 'alt@example.com') } });
    await auth.api.changeEmailEmailOTP({ headers: mine, body: { newEmail: 'neu@example.com', otp: lastCode('neu@example.com') } });
    expect(raw.prepare('SELECT COUNT(*) n FROM session').get()).toEqual({ n: 1 });
  });
});

describe('E-Mail-Wechsel: Kontoübernahme mit gestohlener Sitzung', () => {
  async function victim() {
    const auth = makeAuth();
    await auth.api.sendVerificationOTP({ body: { email: 'opfer@example.com', type: 'sign-in' } });
    const si = await auth.api.signInEmailOTP({ body: { email: 'opfer@example.com', otp: lastCode('opfer@example.com') }, returnHeaders: true });
    return { auth, headers: new Headers({ cookie: si.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') }) };
  }

  it('ohne Code von der aktuellen Adresse gibt es keinen Code an die neue (Angreifer-)Adresse', async () => {
    const { auth, headers } = await victim();
    logs.length = 0;
    await expect(auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'angreifer@example.com' } })).rejects.toThrow();
    await expect(auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'angreifer@example.com', otp: '123456' } })).rejects.toThrow();
    expect(logs.filter((l) => l.includes('angreifer@example.com'))).toEqual([]);
    expect(raw.prepare('SELECT COUNT(*) n FROM verification WHERE identifier LIKE ?').get('change-email-otp-%')).toEqual({ n: 0 });
  });

  it('ein Anmelde-Code gilt nicht als Nachweis der aktuellen Adresse, und der Nachweis lässt sich nur einmal nutzen', async () => {
    const { auth, headers } = await victim();
    await auth.api.sendVerificationOTP({ body: { email: 'opfer@example.com', type: 'sign-in' } });
    const signInCode = lastCode('opfer@example.com');
    await expect(auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'angreifer@example.com', otp: signInCode } })).rejects.toThrow();
    const proof = await currentCode(auth, 'opfer@example.com');
    await auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'angreifer@example.com', otp: proof } });
    await expect(auth.api.requestEmailChangeEmailOTP({ headers, body: { newEmail: 'angreifer2@example.com', otp: proof } })).rejects.toThrow();
  });

  it('der Code an die aktuelle Adresse trägt einen anderen Hinweis als der an die neue', async () => {
    const { otpMail, passkeyAddedMail } = await import('../src/mail');
    expect(otpMail('111111', 'current-email').text).toContain('aktuellen Adresse');
    expect(otpMail('222222', 'new-email').text).toContain('neue Adresse');
    expect(otpMail('333333').text).toContain('nicht anmelden wolltest');
    const pk = passkeyAddedMail(Date.UTC(2026, 0, 2, 12, 0));
    expect(pk.subject).toBe('Neuer Passkey zum Anmelden hinzugefügt');
    expect(pk.text).toContain('Einstellungen');
    expect(pk.text).toContain('2026');
  });
});

describe('Sitzung: frisch nur kurz', () => {
  it('freshAge beträgt 10 Minuten (Standard wäre 24 Stunden)', () => {
    expect(authOptions({ ...env, DB: {} as D1Database }).session.freshAge).toBe(600);
  });
});
