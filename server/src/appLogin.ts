/**
 * Anmeldung der Desktop-App über den System-Browser (RFC 8252, PKCE-artig). Kein Token in einer Adresse, kein Abfragen im Kreis:
 * 1. App: `verifier` (zufällig, bleibt im Arbeitsspeicher), `challenge = base64url(SHA-256(verifier))` → `start` → `requestId`.
 * 2. Browser (angemeldet, Cookie): Person bestätigt → `approve` legt einen Einmal-Code ab (nur dessen Hash) und gibt ihn der Seite.
 * 3. Seite gibt den Code per Deep Link `mitschrift://auth?r=…&code=…` an die App (oder die Person tippt ihn ein).
 * 4. App: `claim` mit `requestId`, `code`, `verifier` → Sitzung (Better-Auth-Plugin in `auth.ts`, Bearer über `set-auth-token`).
 * Wer nur die Adresse der Bestätigungsseite kennt (Phishing-Link), hat weder Verifier noch Code und kann nichts abholen.
 * Reine Funktionen über `Db` (testbar gegen node:sqlite).
 */
import { HttpError, checkB64, hashToken, randomToken, type Db } from './spaces';

/** Kurz: Wer die Anfrage-Kennung der Bestätigungsseite erfährt, hat nur wenige Minuten, sie unterzuschieben. */
export const APP_LOGIN_TTL_MS = 3 * 60 * 1000;
/** Nach so vielen Fehlversuchen beim Abholen ist die Anfrage verbrannt. */
export const APP_LOGIN_MAX_FAILURES = 5;

const GENERIC = 'Die Anmeldung ist abgelaufen oder ungültig. Bitte in der App neu starten.';

interface Row {
  id: string;
  challenge: string;
  status: 'pending' | 'approved' | 'claimed';
  user_id: string | null;
  code_hash: string | null;
  failures: number;
  expires_at: number;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Gleiche Laufzeit unabhängig davon, wo sich die Texte unterscheiden (Länge ist nicht geheim: feste Formate). */
export function safeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export async function challengeOf(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

const idOk = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(id);

/** Browser/System grob aus dem User-Agent („Mac (Safari)“); nichts Genaueres, nie der volle Text. */
export function coarseDevice(ua: string | null | undefined): string | null {
  const u = String(ua ?? '');
  if (!u) return null;
  const os = /Windows/i.test(u) ? 'Windows' : /iPhone|iPad|iPod/i.test(u) ? 'iOS' : /Android/i.test(u) ? 'Android' : /Mac OS X|Macintosh/i.test(u) ? 'Mac' : /Linux|X11/i.test(u) ? 'Linux' : null;
  const browser = /Edg\//i.test(u) ? 'Edge' : /OPR\/|Opera/i.test(u) ? 'Opera' : /Firefox\//i.test(u) ? 'Firefox' : /Chrome\/|CriOS/i.test(u) ? 'Chrome' : /Safari\//i.test(u) ? 'Safari' : /Mitschrift|Tauri/i.test(u) ? 'Mitschrift-App' : null;
  if (os && browser) return `${os} (${browser})`;
  return os ?? browser;
}

export interface AppLoginOrigin {
  device?: string | null;
  country?: string | null;
}

export async function startAppLogin(db: Db, challenge: unknown, origin: AppLoginOrigin = {}, now = Date.now()): Promise<{ requestId: string; expiresAt: number }> {
  const ch = checkB64(challenge, 'Prüfwert', 43, 43);
  await db.all('DELETE FROM app_login WHERE expires_at <= ?', now);
  const requestId = randomToken(16);
  const expiresAt = now + APP_LOGIN_TTL_MS;
  const country = typeof origin.country === 'string' && /^[A-Za-z]{2}$/.test(origin.country) ? origin.country.toUpperCase() : null;
  const device = typeof origin.device === 'string' ? origin.device.slice(0, 60) : null;
  await db.all('INSERT INTO app_login (id, challenge, created_at, expires_at, request_device, request_country) VALUES (?, ?, ?, ?, ?, ?)', requestId, ch, now, expiresAt, device, country);
  return { requestId, expiresAt };
}

/** Für die Bestätigungsseite (angemeldet): woher und wann die offene Anfrage kam. Nur solange sie noch offen ist. */
export async function appLoginInfo(db: Db, requestId: unknown, now = Date.now()): Promise<{ device: string | null; country: string | null; createdAt: number; expiresAt: number }> {
  if (!idOk(requestId)) throw new HttpError(404, 'Diese Anmeldung gibt es nicht.');
  const r = (
    await db.all<{ request_device: string | null; request_country: string | null; created_at: number; expires_at: number }>(
      "SELECT request_device, request_country, created_at, expires_at FROM app_login WHERE id = ? AND status = 'pending' AND expires_at > ?",
      requestId,
      now,
    )
  )[0];
  if (!r) throw new HttpError(404, 'Diese Anmeldung ist abgelaufen oder wurde schon bestätigt. Bitte in der App neu starten.');
  return { device: r.request_device, country: r.request_country, createdAt: r.created_at, expiresAt: r.expires_at };
}

/** Bestätigen (angemeldete Person im Browser): genau einmal, atomar. Gibt den Einmal-Code zurück. */
export async function approveAppLogin(db: Db, requestId: unknown, userId: string, now = Date.now()): Promise<{ code: string }> {
  if (!idOk(requestId)) throw new HttpError(404, 'Diese Anmeldung gibt es nicht.');
  const code = randomToken(32);
  const rows = await db.all<{ id: string }>(
    `UPDATE app_login SET status = 'approved', user_id = ?, code_hash = ? WHERE id = ? AND status = 'pending' AND expires_at > ? RETURNING id`,
    userId,
    await hashToken(code),
    requestId,
    now,
  );
  if (!rows.length) throw new HttpError(409, 'Diese Anmeldung ist abgelaufen oder wurde schon bestätigt. Bitte in der App neu starten.');
  return { code };
}

/**
 * Abholen (App). Jeder Fehler ist derselbe 400er ohne Hinweis, was nicht stimmte. Fehlversuche zählen je Anfrage, ab 5 ist sie verbrannt.
 * Erfolg: Konto-ID; die Zeile wechselt dabei atomar auf `claimed` (zweites Abholen scheitert).
 */
export async function claimAppLogin(db: Db, requestId: unknown, code: unknown, verifier: unknown, now = Date.now()): Promise<{ userId: string }> {
  const fail = (): never => {
    throw new HttpError(400, GENERIC);
  };
  if (!idOk(requestId) || typeof code !== 'string' || typeof verifier !== 'string' || code.length > 128 || verifier.length > 128) return fail();
  const row = (await db.all<Row>('SELECT id, challenge, status, user_id, code_hash, failures, expires_at FROM app_login WHERE id = ?', requestId))[0];
  if (!row || row.expires_at <= now || row.status === 'claimed' || row.failures >= APP_LOGIN_MAX_FAILURES) return fail();
  const miss = async () => {
    await db.all('UPDATE app_login SET failures = failures + 1 WHERE id = ?', requestId);
    return fail();
  };
  // Beide Prüfungen immer ausführen (kein Rückschluss, welche scheiterte).
  const okVerifier = safeEqual(await challengeOf(verifier), row.challenge);
  const okCode = safeEqual(await hashToken(code), row.code_hash ?? '');
  if (row.status !== 'approved' || !row.user_id || !okVerifier || !okCode) return miss();
  const done = await db.all<{ user_id: string }>(
    `UPDATE app_login SET status = 'claimed' WHERE id = ? AND status = 'approved' AND failures < ? AND expires_at > ? RETURNING user_id`,
    requestId,
    APP_LOGIN_MAX_FAILURES,
    now,
  );
  if (!done.length) return fail();
  return { userId: done[0].user_id };
}

export interface AppLoginLimit {
  key: string;
  max: number;
  windowMs: number;
}

/** Mengenbegrenzung je IP für die Endpunkte ohne Anmeldung (Pfade des Plugins unter `/api/auth/app-login/`). */
export function appLoginLimit(req: Request): AppLoginLimit | null {
  if (req.method !== 'POST') return null;
  const path = new URL(req.url).pathname;
  if (path === '/api/auth/app-login/start') return { key: 'app-login-start', max: 10, windowMs: 10 * 60 * 1000 };
  if (path === '/api/auth/app-login/claim') return { key: 'app-login-claim', max: 20, windowMs: 10 * 60 * 1000 };
  return null;
}
