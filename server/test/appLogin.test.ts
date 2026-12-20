import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { betterAuth } from 'better-auth';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_LOGIN_MAX_FAILURES, APP_LOGIN_TTL_MS, appLoginInfo, appLoginLimit, approveAppLogin, challengeOf, claimAppLogin, coarseDevice, safeEqual, startAppLogin } from '../src/appLogin';
import { PROD_ORIGIN, authOptions, guardCustomRoute } from '../src/auth';
import type { Env } from '../src/env';
import { rateLimit } from '../src/pairing';
import { deleteAccountData } from '../src/spaces';
import { addUser, status, testDb } from './testDb';

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob']) addUser(t.raw, u);
});

const VERIFIER = 'v'.repeat(43);
const begin = async (now = 1000, verifier = VERIFIER) => startAppLogin(t.db, await challengeOf(verifier), {}, now);
const row = () => t.raw.prepare('SELECT * FROM app_login').get() as { status: string; user_id: string | null; code_hash: string | null; failures: number };

describe('App-Anmeldung: Ablauf', () => {
  it('Anfrage ist drei Minuten gültig, ungültiger Prüfwert wird abgelehnt', async () => {
    const r = await begin();
    expect(APP_LOGIN_TTL_MS).toBe(3 * 60 * 1000);
    expect(r.expiresAt).toBe(1000 + APP_LOGIN_TTL_MS);
    expect(r.requestId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await status(startAppLogin(t.db, 'kurz'))).toBe(400);
    expect(await status(startAppLogin(t.db, undefined))).toBe(400);
  });

  it('bestätigen, abholen – und nur einmal; der Code steht nur als Hash in der Datenbank', async () => {
    const { requestId } = await begin();
    const { code } = await approveAppLogin(t.db, requestId, 'alice', 2000);
    expect(code.length).toBeGreaterThanOrEqual(43); // 256 Bit
    expect(JSON.stringify(t.raw.prepare('SELECT * FROM app_login').all())).not.toContain(code);
    expect(await claimAppLogin(t.db, requestId, code, VERIFIER, 3000)).toEqual({ userId: 'alice' });
    expect(row().status).toBe('claimed');
    expect(await status(claimAppLogin(t.db, requestId, code, VERIFIER, 3100))).toBe(400);
  });

  it('gleichzeitiges Abholen: genau einer gewinnt', async () => {
    const { requestId } = await begin();
    const { code } = await approveAppLogin(t.db, requestId, 'alice', 2000);
    const res = await Promise.all([1, 2, 3].map(() => status(claimAppLogin(t.db, requestId, code, VERIFIER, 3000))));
    expect(res.filter((s) => s === 0)).toHaveLength(1);
  });
});

describe('App-Anmeldung: Herkunft der Anfrage', () => {
  it('grobes Gerät und Land werden gespeichert und nur für offene Anfragen angezeigt', async () => {
    const ch = await challengeOf(VERIFIER);
    const { requestId } = await startAppLogin(t.db, ch, { device: 'Mac (Safari)', country: 'de' }, 1000);
    expect(await appLoginInfo(t.db, requestId, 2000)).toEqual({ device: 'Mac (Safari)', country: 'DE', createdAt: 1000, expiresAt: 1000 + APP_LOGIN_TTL_MS });
    expect(await status(appLoginInfo(t.db, requestId, 1000 + APP_LOGIN_TTL_MS))).toBe(404);
    expect(await status(appLoginInfo(t.db, 'kurz'))).toBe(404);
    await approveAppLogin(t.db, requestId, 'alice', 2000);
    expect(await status(appLoginInfo(t.db, requestId, 2100))).toBe(404);
  });

  it('ohne Angaben oder mit Müll: leer; kein voller User-Agent, keine IP in der Tabelle', async () => {
    const { requestId } = await startAppLogin(t.db, await challengeOf(VERIFIER), { device: null, country: 'Deutschland' }, 1000);
    expect(await appLoginInfo(t.db, requestId, 1100)).toMatchObject({ device: null, country: null });
    expect(Object.keys(t.raw.prepare('SELECT * FROM app_login').get() as object)).not.toContain('ip');
  });

  it('coarseDevice kürzt den User-Agent auf System und Browser', () => {
    expect(coarseDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15')).toBe('Mac (Safari)');
    expect(coarseDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 Edg/120.0')).toBe('Windows (Edge)');
    expect(coarseDevice('Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0')).toBe('Linux (Firefox)');
    expect(coarseDevice('')).toBeNull();
    expect(coarseDevice(null)).toBeNull();
  });
});

describe('App-Anmeldung: Angriffe', () => {
  it('falscher Verifier und falscher Code scheitern gleich (400, kein Hinweis)', async () => {
    const { requestId } = await begin();
    const { code } = await approveAppLogin(t.db, requestId, 'alice', 2000);
    const a = await claimAppLogin(t.db, requestId, code, 'x'.repeat(43), 3000).catch((e: Error) => e.message);
    const b = await claimAppLogin(t.db, requestId, 'y'.repeat(43), VERIFIER, 3000).catch((e: Error) => e.message);
    expect(a).toBe(b);
    expect(row().status).toBe('approved');
    // Mit den richtigen Angaben klappt es danach noch (zwei Fehlversuche < 5).
    expect(await claimAppLogin(t.db, requestId, code, VERIFIER, 3000)).toEqual({ userId: 'alice' });
  });

  it('Code einer anderen Anfrage passt nicht', async () => {
    const a = await begin(1000);
    const b = await begin(1000, 'w'.repeat(43));
    await approveAppLogin(t.db, a.requestId, 'alice', 2000);
    const { code: codeB } = await approveAppLogin(t.db, b.requestId, 'bob', 2000);
    expect(await status(claimAppLogin(t.db, a.requestId, codeB, VERIFIER, 3000))).toBe(400);
  });

  it('abgelaufen: nicht bestätigen, nicht abholen', async () => {
    const { requestId } = await begin(1000);
    expect(await status(approveAppLogin(t.db, requestId, 'alice', 1000 + APP_LOGIN_TTL_MS))).toBe(409);
    const { requestId: r2 } = await begin(1000, 'q'.repeat(43));
    const { code } = await approveAppLogin(t.db, r2, 'alice', 2000);
    expect(await status(claimAppLogin(t.db, r2, code, 'q'.repeat(43), 1000 + APP_LOGIN_TTL_MS))).toBe(400);
  });

  it('Abholen vor dem Bestätigen scheitert', async () => {
    const { requestId } = await begin();
    expect(await status(claimAppLogin(t.db, requestId, 'z'.repeat(43), VERIFIER, 1500))).toBe(400);
    expect(await status(claimAppLogin(t.db, requestId, '', VERIFIER, 1500))).toBe(400);
  });

  it('zweite Person kann eine schon bestätigte Anfrage nicht übernehmen', async () => {
    const { requestId } = await begin();
    const { code } = await approveAppLogin(t.db, requestId, 'alice', 2000);
    expect(await status(approveAppLogin(t.db, requestId, 'bob', 2100))).toBe(409);
    expect(row().user_id).toBe('alice');
    expect(await claimAppLogin(t.db, requestId, code, VERIFIER, 3000)).toEqual({ userId: 'alice' });
    // Auch nach dem Abholen nicht erneut.
    expect(await status(approveAppLogin(t.db, requestId, 'bob', 3100))).toBe(409);
  });

  it('Bestätigen: unbekannte oder ungültige Anfrage-ID', async () => {
    expect(await status(approveAppLogin(t.db, 'A'.repeat(22), 'alice'))).toBe(409);
    expect(await status(approveAppLogin(t.db, 'kurz', 'alice'))).toBe(404);
    expect(await status(approveAppLogin(t.db, undefined, 'alice'))).toBe(404);
  });

  it('nach fünf Fehlversuchen ist die Anfrage verbrannt – auch mit richtigen Angaben', async () => {
    const { requestId } = await begin();
    const { code } = await approveAppLogin(t.db, requestId, 'alice', 2000);
    for (let i = 0; i < APP_LOGIN_MAX_FAILURES; i++) expect(await status(claimAppLogin(t.db, requestId, `falsch${i}`, VERIFIER, 3000))).toBe(400);
    expect(row().failures).toBe(APP_LOGIN_MAX_FAILURES);
    expect(await status(claimAppLogin(t.db, requestId, code, VERIFIER, 3000))).toBe(400);
    expect(row().status).toBe('approved'); // nie abgeholt
  });

  it('Abholen unbekannter IDs und Müll: generischer Fehler', async () => {
    for (const bad of [undefined, 1, '', 'x'.repeat(200), 'A'.repeat(22)]) expect(await status(claimAppLogin(t.db, bad, 'c', VERIFIER))).toBe(400);
    expect(await status(claimAppLogin(t.db, 'A'.repeat(22), 'c'.repeat(500), VERIFIER))).toBe(400);
  });

  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual('', '')).toBe(true);
  });

  it('abgelaufene Zeilen verschwinden beim nächsten Start; Konto löschen entfernt die eigenen', async () => {
    await begin(1000);
    await begin(1000 + APP_LOGIN_TTL_MS + 1, 'k'.repeat(43));
    expect(t.raw.prepare('SELECT COUNT(*) n FROM app_login').get()).toEqual({ n: 1 });
    const { requestId } = await begin(5000, 'm'.repeat(43));
    await approveAppLogin(t.db, requestId, 'alice', 5100);
    await rateLimit(t.db, 'app-login-approve:alice', 10, 60_000);
    await rateLimit(t.db, 'app-login-approve:bob', 10, 60_000);
    await deleteAccountData(t.db, 'alice', 'alice@example.com');
    expect(t.raw.prepare("SELECT COUNT(*) n FROM app_login WHERE user_id = 'alice'").get()).toEqual({ n: 0 });
    expect(t.raw.prepare('SELECT key FROM rate_limit').all()).toEqual([{ key: 'app-login-approve:bob' }]);
  });
});

describe('App-Anmeldung: Mengenbegrenzung und Routen', () => {
  const r = (method: string, p: string) => new Request(`${PROD_ORIGIN}${p}`, { method });
  it('nur Start und Abholen sind je IP begrenzt', () => {
    expect(appLoginLimit(r('POST', '/api/auth/app-login/start'))?.key).toBe('app-login-start');
    expect(appLoginLimit(r('POST', '/api/auth/app-login/claim'))?.key).toBe('app-login-claim');
    expect(appLoginLimit(r('GET', '/api/auth/app-login/claim'))).toBeNull();
    expect(appLoginLimit(r('POST', '/api/auth/sign-out'))).toBeNull();
    expect(appLoginLimit(r('POST', '/api/app-login/approve'))).toBeNull(); // eigene Route: je Konto begrenzt
  });

  it('je IP: nach dem Limit 429', async () => {
    for (const p of ['start', 'claim']) {
      const lim = appLoginLimit(r('POST', `/api/auth/app-login/${p}`))!;
      for (let i = 0; i < lim.max; i++) await rateLimit(t.db, `${lim.key}:1.2.3.4`, lim.max, lim.windowMs, 1000);
      expect(await status(rateLimit(t.db, `${lim.key}:1.2.3.4`, lim.max, lim.windowMs, 1000))).toBe(429);
      expect(await status(rateLimit(t.db, `${lim.key}:5.6.7.8`, lim.max, lim.windowMs, 1000))).toBe(0);
    }
  });

  it('Bestätigen mit Cookie von fremdem Ursprung: 403 (guardCustomRoute); ohne Origin ebenso; Nicht-JSON 415', async () => {
    const post = (headers: Record<string, string>) => new Request(`${PROD_ORIGIN}/api/app-login/approve`, { method: 'POST', headers, body: '{}' });
    const json = { 'Content-Type': 'application/json' };
    expect((await guardCustomRoute(post({ ...json, Cookie: 'a=b', Origin: 'https://evil.example' }), {} as Env))?.status).toBe(403);
    expect((await guardCustomRoute(post({ ...json, Cookie: 'a=b' }), {} as Env))?.status).toBe(403);
    expect((await guardCustomRoute(post({ 'Content-Type': 'text/plain', Cookie: 'a=b', Origin: PROD_ORIGIN }), {} as Env))?.status).toBe(415);
    expect(await guardCustomRoute(post({ ...json, Cookie: 'a=b', Origin: PROD_ORIGIN }), {} as Env)).toBeNull();
  });

  it('Bestätigen ohne Anmeldung (401): die Route steht hinter der Sitzungsprüfung in index.ts', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/index.ts'), 'utf8');
    const gate = src.indexOf("return text('Bitte anmelden.', 401);\n\n  if (path === '/api/account'");
    const route = src.indexOf("path === '/api/app-login/approve'");
    expect(gate).toBeGreaterThan(0);
    expect(route).toBeGreaterThan(gate);
  });
});

describe('App-Anmeldung: Better-Auth-Plugin', () => {
  const SECRET = 'x'.repeat(40);
  const env = { BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: PROD_ORIGIN, DB: {} as D1Database } as Env;
  const call = (auth: ReturnType<typeof betterAuth>, p: string, body: unknown) =>
    auth.handler(new Request(`${PROD_ORIGIN}/api/auth/app-login/${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'tauri://localhost' }, body: JSON.stringify(body) }));

  it('Start und Abholen über die echten Routen: Sitzung als Bearer-Token, einmalig', async () => {
    // Das Plugin spricht D1 an; hier ein D1-Ersatz über node:sqlite.
    const d1 = {
      prepare: (sql: string) => ({
        bind: (...p: unknown[]) => ({
          all: async () => ({ results: t.raw.prepare(sql).all(...(p as never[])) }),
          run: async () => (t.raw.prepare(sql).run(...(p as never[])), { success: true }),
        }),
      }),
      batch: async () => [],
    } as unknown as D1Database;
    const auth = betterAuth({ ...authOptions({ ...env, DB: d1 }), database: t.raw } as never);
    const s = await call(auth, 'start', { challenge: await challengeOf(VERIFIER) });
    expect(s.status).toBe(200);
    const { requestId } = (await s.json()) as { requestId: string };
    const { code } = await approveAppLogin(t.db, requestId, 'alice', Date.now());
    const bad = await call(auth, 'claim', { requestId, code, verifier: 'x'.repeat(43) });
    expect(bad.status).toBe(400);
    expect(bad.headers.get('set-auth-token')).toBeNull();
    const ok = await call(auth, 'claim', { requestId, code, verifier: VERIFIER });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('set-auth-token')).toBeTruthy();
    expect(t.raw.prepare("SELECT COUNT(*) n FROM session WHERE userId = 'alice'").get()).toEqual({ n: 1 });
    expect((await call(auth, 'claim', { requestId, code, verifier: VERIFIER })).status).toBe(400);
    expect(t.raw.prepare("SELECT COUNT(*) n FROM session WHERE userId = 'alice'").get()).toEqual({ n: 1 });
  });
});
