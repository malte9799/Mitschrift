import { beforeEach, describe, expect, it } from 'vitest';
import { OTP_LIMIT_MESSAGE, OTP_PER_EMAIL, OTP_PER_IP, OTP_WINDOW_MS, isOtpSendRequest, limitOtpRequest, otpTarget } from '../src/otpLimit';
import { status, testDb } from './testDb';

let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
});

describe('Anmeldecodes begrenzen', () => {
  it('höchstens 5 je Adresse und Stunde (Groß-/Kleinschreibung egal), danach wieder frei', async () => {
    for (let i = 0; i < OTP_PER_EMAIL; i++) expect(await status(limitOtpRequest(t.db, i % 2 ? 'A@x.de' : 'a@x.de', `ip${i}`, 100 + i))).toBe(0);
    expect(await status(limitOtpRequest(t.db, ' a@x.de ', 'ipX', 200))).toBe(429);
    expect(await status(limitOtpRequest(t.db, 'b@x.de', 'ipX', 200))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'a@x.de', 'ipY', 100 + OTP_WINDOW_MS))).toBe(0);
  });

  it('höchstens 20 je IP und Stunde, danach wieder frei', async () => {
    for (let i = 0; i < OTP_PER_IP; i++) expect(await status(limitOtpRequest(t.db, `u${i}@x.de`, '1.2.3.4', 100))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'neu@x.de', '1.2.3.4', 200))).toBe(429);
    expect(await status(limitOtpRequest(t.db, 'neu@x.de', '5.6.7.8', 200))).toBe(0);
    expect(await status(limitOtpRequest(t.db, 'neu2@x.de', '1.2.3.4', 100 + OTP_WINDOW_MS))).toBe(0);
  });

  it('meldet die deutsche Meldung', async () => {
    for (let i = 0; i < OTP_PER_EMAIL; i++) await limitOtpRequest(t.db, 'a@x.de', 'ip', 1);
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

  it('Ziel ist die neue Adresse beim Wechsel (sonst ließe sich über `email` ein Fremder zumüllen)', () => {
    expect(otpTarget({ email: 'a@x.de' })).toBe('a@x.de');
    expect(otpTarget({ newEmail: 'neu@x.de' })).toBe('neu@x.de');
    expect(otpTarget({ email: 'a@x.de', newEmail: 'neu@x.de' })).toBe('neu@x.de');
    expect(otpTarget({})).toBe('');
  });

  it('der Wechsel teilt sich das Kontingent der Adresse mit dem Anmelden', async () => {
    for (let i = 0; i < OTP_PER_EMAIL; i++) await limitOtpRequest(t.db, otpTarget({ newEmail: 'opfer@x.de' }), `ip${i}`, 1);
    expect(await status(limitOtpRequest(t.db, otpTarget({ email: 'opfer@x.de' }), 'ipZ', 2))).toBe(429);
  });
});
