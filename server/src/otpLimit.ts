/** Mengenbegrenzung für Anmeldecodes (Better Auths eigene Begrenzung liegt im Speicher und taugt auf Workers nicht). */
import { rateLimit } from './pairing';
import type { Db } from './spaces';

/** Je Adresse über alle IPs: nur eine lockere Obergrenze (sonst könnte ein Fremder die Adresse einer Person für eine Stunde sperren). */
export const OTP_PER_EMAIL = 10;
/** Je (Adresse, IP) streng: Wer sich selbst anmeldet, kommt von einer IP. */
export const OTP_PER_PAIR = 3;
export const OTP_PAIR_WINDOW_MS = 10 * 60 * 1000;
/** Mindestabstand zwischen zwei Codes für dieselbe (Adresse, IP). */
export const OTP_COOLDOWN_MS = 45 * 1000;
export const OTP_PER_IP = 20;
export const OTP_WINDOW_MS = 60 * 60 * 1000;
export const OTP_LIMIT_MESSAGE = 'Zu viele Codes angefordert. Bitte warte etwas.';

/**
 * Wirft `HttpError(429)`, wenn für diese Adresse oder IP zu viele Codes angefordert wurden. Reihenfolge von eng nach weit: eine
 * abgewiesene Anfrage zählt so nicht gegen die weiteren Kontingente (zum Beispiel das der Adresse).
 */
export async function limitOtpRequest(db: Db, email: string, ip: string, now = Date.now()): Promise<void> {
  const mail = email.trim().toLowerCase();
  const wrap = (p: Promise<void>) =>
    p.catch((e: { status?: number }) => {
      if (e?.status === 429) throw Object.assign(e, { message: OTP_LIMIT_MESSAGE });
      throw e;
    });
  await wrap(rateLimit(db, `otp-cool:${mail}|${ip}`, 1, OTP_COOLDOWN_MS, now));
  await wrap(rateLimit(db, `otp-pair:${mail}|${ip}`, OTP_PER_PAIR, OTP_PAIR_WINDOW_MS, now));
  await wrap(rateLimit(db, `otp-mail:${mail}`, OTP_PER_EMAIL, OTP_WINDOW_MS, now));
  await wrap(rateLimit(db, `otp-ip:${ip}`, OTP_PER_IP, OTP_WINDOW_MS, now));
}

/** Anfragen, die eine E-Mail mit Code auslösen: Anmelden und E-Mail-Adresse ändern (der Code geht an die neue Adresse). */
const OTP_SEND_PATHS = new Set(['/api/auth/email-otp/send-verification-otp', '/api/auth/email-otp/request-email-change']);

export function isOtpSendRequest(req: Request): boolean {
  return req.method === 'POST' && OTP_SEND_PATHS.has(new URL(req.url).pathname);
}

/** Pfade, an denen Codes geprüft werden (Anmelden, E-Mail-Wechsel). */
const OTP_VERIFY_PATHS = new Set(['/api/auth/sign-in/email-otp', '/api/auth/email-otp/change-email']);

export function isOtpVerifyRequest(req: Request): boolean {
  return req.method === 'POST' && OTP_VERIFY_PATHS.has(new URL(req.url).pathname);
}

/**
 * Pfade des E-Mail-Code-Plugins, die die App nicht nutzt (es gibt kein Passwort; Prüfen/Bestätigen laufen über Anmelden und Wechsel).
 * Sie werden vor Better Auth mit 404 beantwortet: Passwort-Rücksetzen verschickt Mails und umgeht die Mengenbegrenzung.
 */
const OTP_BLOCKED_PATHS = new Set([
  '/api/auth/email-otp/request-password-reset',
  '/api/auth/forget-password/email-otp',
  '/api/auth/email-otp/reset-password',
  '/api/auth/email-otp/check-verification-otp',
  '/api/auth/email-otp/verify-email',
]);

export function isBlockedOtpPath(req: Request): boolean {
  return OTP_BLOCKED_PATHS.has(new URL(req.url).pathname);
}

/** Die Adresse, an die der Code geht: beim Wechsel `newEmail`, sonst `email` (je Pfad, nicht „was zuerst da ist“). */
export function otpTarget(path: string, body: { email?: unknown; newEmail?: unknown }): string {
  const v = path === '/api/auth/email-otp/request-email-change' || path === '/api/auth/email-otp/change-email' ? body.newEmail : body.email;
  return typeof v === 'string' ? v : '';
}

export const OTP_VERIFY_PER_PAIR = 20;
export const OTP_VERIFY_PER_EMAIL = 60;
export const OTP_VERIFY_PER_IP = 100;

/**
 * Begrenzt Prüfversuche: je (Adresse, IP) streng, je Adresse insgesamt lockerer (ein Fremder mit anderer IP kann so nicht
 * leichter sperren als bisher: Better Auth lässt ohnehin nur 3 Versuche je Code), je IP als Obergrenze.
 */
export async function limitOtpVerify(db: Db, email: string, ip: string, now = Date.now()): Promise<void> {
  const mail = email.trim().toLowerCase();
  await rateLimit(db, `otpv-ip:${ip}`, OTP_VERIFY_PER_IP, OTP_WINDOW_MS, now);
  await rateLimit(db, `otpv-mail:${mail}`, OTP_VERIFY_PER_EMAIL, OTP_WINDOW_MS, now);
  await rateLimit(db, `otpv-pair:${mail}|${ip}`, OTP_VERIFY_PER_PAIR, OTP_WINDOW_MS, now);
}
