/** Mengenbegrenzung für Anmeldecodes (Better Auths eigene Begrenzung liegt im Speicher und taugt auf Workers nicht). */
import { rateLimit } from './pairing';
import type { Db } from './spaces';

export const OTP_PER_EMAIL = 5;
export const OTP_PER_IP = 20;
export const OTP_WINDOW_MS = 60 * 60 * 1000;
export const OTP_LIMIT_MESSAGE = 'Zu viele Codes angefordert. Bitte warte etwas.';

/** Wirft `HttpError(429)`, wenn für diese Adresse oder IP in der letzten Stunde zu viele Codes angefordert wurden. */
export async function limitOtpRequest(db: Db, email: string, ip: string, now = Date.now()): Promise<void> {
  const mail = email.trim().toLowerCase();
  const wrap = (p: Promise<void>) =>
    p.catch((e: { status?: number }) => {
      if (e?.status === 429) throw Object.assign(e, { message: OTP_LIMIT_MESSAGE });
      throw e;
    });
  await wrap(rateLimit(db, `otp-ip:${ip}`, OTP_PER_IP, OTP_WINDOW_MS, now));
  await wrap(rateLimit(db, `otp-mail:${mail}`, OTP_PER_EMAIL, OTP_WINDOW_MS, now));
}

/** Anfragen, die eine E-Mail mit Code auslösen: Anmelden und E-Mail-Adresse ändern (der Code geht an die neue Adresse). */
const OTP_SEND_PATHS = new Set(['/api/auth/email-otp/send-verification-otp', '/api/auth/email-otp/request-email-change']);

export function isOtpSendRequest(req: Request): boolean {
  return req.method === 'POST' && OTP_SEND_PATHS.has(new URL(req.url).pathname);
}

/** Die Adresse, an die der Code geht (`email` beim Anmelden, `newEmail` beim Wechsel). */
export function otpTarget(body: { email?: unknown; newEmail?: unknown }): string {
  const v = typeof body.newEmail === 'string' ? body.newEmail : body.email;
  return typeof v === 'string' ? v : '';
}
