import { beforeEach, describe, expect, it } from 'vitest';
import { OTP_LIMIT_MESSAGE, OTP_PER_EMAIL, OTP_PER_IP, OTP_WINDOW_MS, limitOtpRequest } from '../src/otpLimit';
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
