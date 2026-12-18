import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform', () => ({ isTauri: false }));
vi.mock('./sessionToken', () => ({ getToken: () => null, tokenReady: () => Promise.resolve() }));

const g = await import('./sessionGate');

const mem = () => {
  const m = new Map<string, string>();
  return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } };
};
const loc = (pathname = '/', search = '', hash = '') => ({ pathname, search, hash });

beforeEach(() => g.resetSessionGateForTests());

describe('Sitzungsabfrage nur mit Anlass', () => {
  it('ohne Marker und ohne Anmelde-Adresse: keine Abfrage', () => {
    expect(g.shouldQuerySession(mem().s, loc('/n/abc'), false, null)).toBe(false);
  });
  it('mit Marker: Abfrage', () => {
    const { s } = mem();
    g.setAccountMarker(s);
    expect(g.shouldQuerySession(s, loc(), false, null)).toBe(true);
    g.clearAccountMarker(s);
    expect(g.shouldQuerySession(s, loc(), false, null)).toBe(false);
  });
  it('Anmelde-Adressen lösen eine Abfrage aus', () => {
    for (const l of [loc('/koppeln'), loc('/app-login', '?r=x'), loc('/', '', '#sync=a.b.c'), loc('/', '?abo=ok'), loc('/', '?code=1&state=2'), loc('/', '?error=access_denied')])
      expect(g.shouldQuerySession(mem().s, l, false, null)).toBe(true);
    expect(g.shouldQuerySession(mem().s, loc('/handbuch'), false, null)).toBe(false);
  });
  it('allowSessionQuery (Anmelde-Dialog, Konto-Einstellungen) erlaubt die Abfrage', () => {
    g.allowSessionQuery();
    expect(g.shouldQuerySession(mem().s, loc(), false, null)).toBe(true);
  });
  it('App: nur mit Token', () => {
    expect(g.shouldQuerySession(mem().s, loc(), true, null)).toBe(false);
    expect(g.shouldQuerySession(mem().s, loc(), true, 'tok')).toBe(true);
  });
  it('alter Beta-Schalter wird zum Marker', () => {
    const { s, m } = mem();
    m.set(g.LEGACY_BETA_KEY, '1');
    g.migrateLegacyMarker(s);
    expect(g.hasAccountMarker(s)).toBe(true);
    const o = mem();
    g.migrateLegacyMarker(o.s);
    expect(g.hasAccountMarker(o.s)).toBe(false);
  });
  it('erfolgreiche Anmeldung setzt, Abmelden/Löschen entfernt den Marker; Fehlschläge ändern nichts', () => {
    const { s } = mem();
    g.trackAuthResponse('https://x/api/auth/sign-in/social', false, s);
    expect(g.hasAccountMarker(s)).toBe(false);
    for (const p of ['/api/auth/sign-in/email-otp', '/api/auth/sign-in/social', '/api/auth/passkey/verify-authentication']) {
      g.clearAccountMarker(s);
      g.trackAuthResponse(`https://x${p}`, true, s);
      expect(g.hasAccountMarker(s)).toBe(true);
    }
    g.trackAuthResponse('https://x/api/auth/sign-out', true, s);
    expect(g.hasAccountMarker(s)).toBe(false);
    g.setAccountMarker(s);
    g.trackAuthResponse('https://x/api/auth/delete-user', true, s);
    expect(g.hasAccountMarker(s)).toBe(false);
  });
  it('Sitzungsergebnis: Nutzer setzt, keine Sitzung löscht den Marker', () => {
    const { s } = mem();
    g.trackSessionResult(true, s);
    expect(g.hasAccountMarker(s)).toBe(true);
    g.trackSessionResult(false, s);
    expect(g.hasAccountMarker(s)).toBe(false);
  });
  it('gesperrter fetch: get-session ohne Anlass bleibt lokal (kein Netz), mit Anlass geht er durch', async () => {
    const base = vi.fn(async () => new Response('{"user":{"id":"1"}}', { status: 200 }));
    const f = g.makeGatedFetch(base as unknown as typeof fetch);
    const r = await f('https://x/api/auth/get-session');
    expect(await r.json()).toBeNull();
    expect(base).not.toHaveBeenCalled();
    g.allowSessionQuery();
    await f('https://x/api/auth/get-session');
    expect(base).toHaveBeenCalledOnce();
  });
});
