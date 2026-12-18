import { beforeEach, describe, expect, it } from 'vitest';
import { OTP_COOLDOWN_MS, OTP_LIMIT_MESSAGE, OTP_PAIR_WINDOW_MS, OTP_PER_EMAIL, OTP_PER_IP, OTP_PER_PAIR, OTP_WINDOW_MS, isBlockedOtpPath, isOtpSendRequest, isOtpVerifyRequest, limitOtpRequest, limitOtpVerify, OTP_VERIFY_PER_PAIR, OTP_VERIFY_PER_EMAIL, otpTarget } from '../src/otpLimit';
import { status, testDb } from './testDb';

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
});

describe('Anmeldecodes begrenzen', () => {
  const GAP = OTP_COOLDOWN_MS + 1;

  it('Wartezeit: derselbe Absender (Adresse + IP) muss zwischen zwei Codes warten', async () => {
    expect(await status(limitOtpRequest(t.db, 'a@x.de', '1.1.1.1', 1000))).toBe(0);
    expect(await status(limitOtpRequest(t.db, ' A@x.de ', '1.1.1.1', 1000 + 5000))).toBe(429);
    expect(await status(limitOtpRequest(t.db, 'a@x.de', '1.1.1.1', 1000 + GAP))).toBe(0);
    // Andere IP oder andere Adresse: keine Wartezeit.
    expect(await status(limitOtpRequest(t.db, 'a@x.de', '2.2.2.2', 1000 + 5000))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'b@x.de', '1.1.1.1', 1000 + 5000))).toBe(0);
  });

  it('höchstens 3 je (Adresse, IP) und 10 Minuten, danach wieder frei', async () => {
    for (let i = 0; i < OTP_PER_PAIR; i++) expect(await status(limitOtpRequest(t.db, 'a@x.de', '1.1.1.1', 100 + i * GAP))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'a@x.de', '1.1.1.1', 100 + OTP_PER_PAIR * GAP))).toBe(429);
    expect(await status(limitOtpRequest(t.db, 'a@x.de', '1.1.1.1', 100 + OTP_PAIR_WINDOW_MS + GAP))).toBe(0);
  });

  it('ein Fremder mit eigener IP kann die Adresse nicht sperren: je IP nur 3, über alle IPs erst bei 10 je Stunde', async () => {
    // Angreifer von einer IP: nach 3 Codes ist Schluss, das Kontingent der Adresse ist damit nur zu 3/10 belegt.
    for (let i = 0; i < OTP_PER_PAIR; i++) await limitOtpRequest(t.db, 'opfer@x.de', '6.6.6.6', 100 + i * GAP);
    expect(await status(limitOtpRequest(t.db, 'opfer@x.de', '6.6.6.6', 100 + 3 * GAP))).toBe(429);
    // Die Person selbst kommt von ihrer IP durch.
    expect(await status(limitOtpRequest(t.db, 'opfer@x.de', '9.9.9.9', 100 + 3 * GAP))).toBe(0);
    // Viele Angreifer-IPs erreichen die lockere Obergrenze je Adresse (zählt auch die Versuche des Opfers).
    let blocked = 0;
    for (let i = 0; i < OTP_PER_EMAIL + 2; i++) if ((await status(limitOtpRequest(t.db, 'opfer@x.de', `7.7.7.${i}`, 100 + 4 * GAP))) === 429) blocked++;
    expect(blocked).toBeGreaterThan(0);
    expect(await status(limitOtpRequest(t.db, 'opfer@x.de', '9.9.9.9', 100 + OTP_WINDOW_MS + 10 * GAP))).toBe(0);
  });

  it('höchstens 20 je IP und Stunde, danach wieder frei', async () => {
    for (let i = 0; i < OTP_PER_IP; i++) expect(await status(limitOtpRequest(t.db, `u${i}@x.de`, '1.2.3.4', 100))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'neu@x.de', '1.2.3.4', 200))).toBe(429);
    expect(await status(limitOtpRequest(t.db, 'neu@x.de', '5.6.7.8', 200))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'neu2@x.de', '1.2.3.4', 100 + OTP_WINDOW_MS))).toBe(0);
  });

  it('eine abgewiesene Anfrage zählt nicht gegen das Kontingent der Adresse', async () => {
    await limitOtpRequest(t.db, 'a@x.de', 'ip', 1000);
    for (let i = 0; i < 30; i++) await limitOtpRequest(t.db, 'a@x.de', 'ip', 1001 + i).catch(() => undefined);
    const n = (t.raw.prepare("SELECT count n FROM rate_limit WHERE key = 'otp-mail:a@x.de'").get() as { n: number }).n;
    expect(n).toBe(1);
  });

  it('meldet die deutsche Meldung', async () => {
    await limitOtpRequest(t.db, 'a@x.de', 'ip', 1);
    await expect(limitOtpRequest(t.db, 'a@x.de', 'ip', 2)).rejects.toThrow(OTP_LIMIT_MESSAGE);
  });
});

describe('Welche Anfragen einen Code auslösen', () => {
  const post = (path: string, method = 'POST') => new Request(`https://notes.maltee.dev${path}`, { method });
  it('Anmelden und E-Mail-Wechsel zählen, anderes nicht', () => {
    expect(isOtpSendRequest(post('/api/auth/email-otp/send-verification-otp'))).toBe(true);
    expect(isOtpSendRequest(post('/api/auth/email-otp/request-email-change'))).toBe(true);
    expect(isOtpSendRequest(post('/api/auth/email-otp/request-email-change', 'GET'))).toBe(false);
    expect(isOtpSendRequest(post('/api/auth/sign-in/email-otp'))).toBe(false);
  });

  it('Ziel richtet sich nach dem Pfad (sonst ließe sich über `email` + `newEmail` ein Fremder zumüllen)', () => {
    const send = '/api/auth/email-otp/send-verification-otp';
    const change = '/api/auth/email-otp/request-email-change';
    expect(otpTarget(send, { email: 'a@x.de' })).toBe('a@x.de');
    expect(otpTarget(send, { email: 'opfer@x.de', newEmail: 'zufall1@x.de' })).toBe('opfer@x.de');
    expect(otpTarget(change, { newEmail: 'neu@x.de' })).toBe('neu@x.de');
    expect(otpTarget(change, { email: 'a@x.de', newEmail: 'neu@x.de' })).toBe('neu@x.de');
    expect(otpTarget(send, {})).toBe('');
  });

  it('der Wechsel teilt sich das Kontingent der Adresse mit dem Anmelden', async () => {
    for (let i = 0; i < OTP_PER_EMAIL; i++) await limitOtpRequest(t.db, otpTarget('/api/auth/email-otp/request-email-change', { newEmail: 'opfer@x.de' }), `ip${i}`, 1);
    expect(await status(limitOtpRequest(t.db, otpTarget('/api/auth/email-otp/send-verification-otp', { email: 'opfer@x.de' }), 'ipZ', 2))).toBe(429);
  });

  it('Wechsel in zwei Schritten: Schritt 1 zählt auf die aktuelle, Schritt 2 auf die neue Adresse', () => {
    const send = '/api/auth/email-otp/send-verification-otp';
    const change = '/api/auth/email-otp/request-email-change';
    // Schritt 1: `email` = aktuelle Adresse (Code kommt dorthin), Schritt 2: `newEmail`, obwohl der Code der aktuellen Adresse im Text mitkommt.
    expect(otpTarget(send, { email: 'alt@x.de' })).toBe('alt@x.de');
    expect(otpTarget(change, { newEmail: 'neu@x.de', otp: '123456' } as never)).toBe('neu@x.de');
  });
});

describe('Ungenutzte Code-Pfade', () => {
  const req = (path: string) => new Request(`https://notes.maltee.dev${path}`, { method: 'POST' });
  it('Passwort-Rücksetzen und Co. sind gesperrt, Anmelden und Wechsel nicht', () => {
    for (const p of ['request-password-reset', 'reset-password', 'check-verification-otp', 'verify-email']) expect(isBlockedOtpPath(req(`/api/auth/email-otp/${p}`))).toBe(true);
    expect(isBlockedOtpPath(req('/api/auth/forget-password/email-otp'))).toBe(true);
    for (const p of ['/api/auth/sign-in/email-otp', '/api/auth/email-otp/send-verification-otp', '/api/auth/email-otp/change-email']) expect(isBlockedOtpPath(req(p))).toBe(false);
  });
  it('Prüfpfade werden erkannt', () => {
    expect(isOtpVerifyRequest(req('/api/auth/sign-in/email-otp'))).toBe(true);
    expect(isOtpVerifyRequest(req('/api/auth/email-otp/change-email'))).toBe(true);
    expect(isOtpVerifyRequest(req('/api/auth/email-otp/send-verification-otp'))).toBe(false);
  });
});

describe('Prüfversuche begrenzen', () => {
  it('je (Adresse, IP) streng: andere IPs und Adressen bleiben frei', async () => {
    for (let i = 0; i < OTP_VERIFY_PER_PAIR; i++) await limitOtpVerify(t.db, 'a@x.de', '1.1.1.1', 10);
    expect(await status(limitOtpVerify(t.db, 'A@x.de', '1.1.1.1', 11))).toBe(429);
    expect(await status(limitOtpVerify(t.db, 'a@x.de', '2.2.2.2', 11))).toBe(0);
    expect(await status(limitOtpVerify(t.db, 'b@x.de', '1.1.1.1', 11))).toBe(0);
    expect(await status(limitOtpVerify(t.db, 'a@x.de', '1.1.1.1', 10 + OTP_WINDOW_MS))).toBe(0);
  });
  it('je Adresse insgesamt lockerer, auch über viele IPs', async () => {
    for (let i = 0; i < OTP_VERIFY_PER_EMAIL; i++) await limitOtpVerify(t.db, 'c@x.de', `ip${i}`, 10);
    expect(await status(limitOtpVerify(t.db, 'c@x.de', 'neu', 11))).toBe(429);
  });
});
