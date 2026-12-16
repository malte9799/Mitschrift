import { beforeEach, describe, expect, it } from 'vitest';
import { CLAIM_GRACE_MS } from '../src/pairing';
import {
  GRANT_TTL_MS,
  approveGrant,
  claimGrant,
  consumeUserTicket,
  createOffer,
  createRequest,
  getGrant,
  issueUserTicket,
  joinOffer,
  listOpenRequests,
  pollGrant,
  rejectGrant,
  releaseRequest,
  respondRequest,
  revealNonce,
  submitNonce,
} from '../src/unlock';
import { addUser, status, testDb } from './testDb';

const DEV = 'D'.repeat(43);
const APP = 'A'.repeat(43);
const APP2 = 'B'.repeat(43);
const MAC = 'M'.repeat(43);
const COM = 'C'.repeat(43);
const NONCE_N = 'n'.repeat(22);
const NONCE_A = 'a'.repeat(22);
let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob']) addUser(t.raw, u);
});

/** Beantworten bis zum aufgedeckten Zufallswert (danach darf bestätigt werden). */
async function answer(r: { id: string; pollSecret: string }, key = APP, now = 1200) {
  await respondRequest(t.db, r.id, 'alice', key, COM, now);
  await submitNonce(t.db, r.id, r.pollSecret, NONCE_N, now + 1);
  await revealNonce(t.db, r.id, 'alice', key, NONCE_A, now + 2);
}

const req = (user = 'alice', now = 1000) => createRequest(t.db, user, { publicKey: DEV, userAgent: 'Mozilla/5.0 (iPhone) Safari/605', place: 'Berlin, DE' }, now);

describe('Freigabe-Anfrage eines gesperrten Geräts', () => {
  it('Ablauf: anfragen, übernehmen, bestätigen, abholen – einmal', async () => {
    const r = await req();
    expect(r.expiresAt).toBe(1000 + GRANT_TTL_MS);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1100)).toEqual({ status: 'pending' });
    const open = await listOpenRequests(t.db, 'alice', 1100);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: r.id, deviceKey: DEV, place: 'Berlin, DE', taken: false });
    await respondRequest(t.db, r.id, 'alice', APP, COM, 1200);
    expect((await listOpenRequests(t.db, 'alice', 1200))[0].taken).toBe(true);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1300)).toEqual({ status: 'pending', approverKey: APP, approverCommit: COM });
    await submitNonce(t.db, r.id, r.pollSecret, NONCE_N, 1310);
    await revealNonce(t.db, r.id, 'alice', APP, NONCE_A, 1320);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1330)).toMatchObject({ approverNonce: NONCE_A });
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1300)).toBeNull(); // noch nicht bestätigt
    await approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'SEALED' }, 1400);
    expect((await pollGrant(t.db, r.id, r.pollSecret, 1500)).status).toBe('approved');
    expect(await listOpenRequests(t.db, 'alice', 1500)).toHaveLength(0);
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1500)).toEqual({ userId: 'alice', sealedAmk: 'SEALED' });
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1600)).toBeNull();
    expect((t.raw.prepare('SELECT sealed_amk FROM device_grant').get() as { sealed_amk: string | null }).sealed_amk).toBeNull();
  });

  it('ist ans Konto gebunden: Fremde sehen, beantworten und bestätigen nichts', async () => {
    const r = await req('alice');
    expect(await listOpenRequests(t.db, 'bob', 1100)).toHaveLength(0);
    expect(await status(respondRequest(t.db, r.id, 'bob', APP, COM, 1100))).toBe(404);
    expect(await status(getGrant(t.db, r.id, 'bob', 1100))).toBe(404);
    expect(await status(rejectGrant(t.db, r.id, 'bob', 1100))).toBe(404);
    await answer(r, APP, 1100);
    expect(await status(approveGrant(t.db, r.id, 'bob', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1200))).toBe(404);
    // Auch abholen: nur mit Annas Sitzung (und dem Geheimnis).
    await approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1200);
    expect(await status(claimGrant(t.db, r.id, r.pollSecret, 'request', 'bob', 1300))).toBe(404);
    expect(await status(claimGrant(t.db, r.id, 'f'.repeat(43), 'request', 'alice', 1300))).toBe(404);
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1300)).not.toBeNull();
  });

  it('wer zuerst übernimmt, bekommt sie; nach dem Loslassen kann ein anderes Gerät; nur das übernehmende bestätigt', async () => {
    const r = await req();
    await respondRequest(t.db, r.id, 'alice', APP, COM, 1100);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP2, COM, 1150))).toBe(409);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP, COM, 1160))).toBe(0); // dasselbe Gerät darf erneut
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP2, sealedAmk: 'S' }, 1200))).toBe(409);
    await releaseRequest(t.db, r.id, 'alice', APP2); // falscher Schlüssel: nichts passiert
    expect(await status(respondRequest(t.db, r.id, 'alice', APP2, COM, 1250))).toBe(409);
    await releaseRequest(t.db, r.id, 'alice', APP);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP2, COM, 1300))).toBe(0);
  });

  it('bestätigen nur für den gespeicherten Geräteschlüssel (nichts landet bei einem unbekannten Gerät)', async () => {
    const r = await req();
    await respondRequest(t.db, r.id, 'alice', APP, COM, 1100);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: 'X'.repeat(43), approverKey: APP, sealedAmk: 'S' }, 1200))).toBe(409);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, 1200))).toBe(400); // approverKey fehlt
  });

  it('ablehnen beendet die Anfrage; das neue Gerät sieht „rejected“; danach geht nichts mehr', async () => {
    const r = await req();
    await rejectGrant(t.db, r.id, 'alice', 1100);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1200)).toEqual({ status: 'rejected' });
    expect(await status(respondRequest(t.db, r.id, 'alice', APP, COM, 1200))).toBe(409);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1200))).toBe(409);
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1200)).toBeNull();
    expect(await status(rejectGrant(t.db, r.id, 'alice', 1300))).toBe(409);
  });

  it('läuft nach zwei Minuten ab: nichts mehr beantworten; Abholen nur kurz nach der Bestätigung; aufgeräumt wird beim nächsten Anlegen', async () => {
    const r = await req();
    const end = 1000 + GRANT_TTL_MS;
    expect(await listOpenRequests(t.db, 'alice', end)).toHaveLength(0);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP, COM, end))).toBe(409);
    expect(await status(getGrant(t.db, r.id, 'alice', end))).toBe(410);
    expect((await pollGrant(t.db, r.id, r.pollSecret, end)).status).toBe('expired');
    const q = await req('alice', 1000);
    await answer(q, APP, 1100);
    await approveGrant(t.db, q.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, end - 1);
    expect(await claimGrant(t.db, q.id, q.pollSecret, 'request', 'alice', end + CLAIM_GRACE_MS)).toBeNull();
    const s = await req('alice', 1000);
    await answer(s, APP, 1100);
    await approveGrant(t.db, s.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, end - 1);
    expect(await claimGrant(t.db, s.id, s.pollSecret, 'request', 'alice', end + 100)).not.toBeNull();
    await req('alice', end + CLAIM_GRACE_MS + 10);
    expect((t.raw.prepare('SELECT count(*) n FROM device_grant').get() as { n: number }).n).toBe(1);
  });

  it('ungültiger Schlüssel wird abgelehnt', async () => {
    expect(await status(createRequest(t.db, 'alice', { publicKey: 'kurz' }))).toBe(400);
  });
});

describe('Commit-Reveal der Freigabe-Anfrage (Reihenfolge erzwingt der Server)', () => {
  it('Zufallswert des neuen Geräts erst nach der Verpflichtung, und nur einmal je Verpflichtung', async () => {
    const r = await req();
    expect(await status(submitNonce(t.db, r.id, r.pollSecret, NONCE_N, 1100))).toBe(409); // noch keine Verpflichtung
    await respondRequest(t.db, r.id, 'alice', APP, COM, 1150);
    expect(await status(submitNonce(t.db, r.id, 'f'.repeat(43), NONCE_N, 1200))).toBe(404);
    expect(await status(submitNonce(t.db, r.id, r.pollSecret, 'kurz', 1200))).toBe(400);
    expect(await status(submitNonce(t.db, r.id, r.pollSecret, NONCE_N, 1200))).toBe(0);
    expect(await status(submitNonce(t.db, r.id, r.pollSecret, 'x'.repeat(22), 1250))).toBe(409); // nicht überschreibbar
  });

  it('Aufdecken erst nach dem Zufallswert des neuen Geräts, nur vom übernehmenden Gerät, nur einmal', async () => {
    const r = await req();
    await respondRequest(t.db, r.id, 'alice', APP, COM, 1100);
    expect(await status(revealNonce(t.db, r.id, 'alice', APP, NONCE_A, 1150))).toBe(409); // zu früh
    await submitNonce(t.db, r.id, r.pollSecret, NONCE_N, 1200);
    expect(await status(revealNonce(t.db, r.id, 'alice', APP2, NONCE_A, 1250))).toBe(409); // anderes Gerät
    expect(await status(revealNonce(t.db, r.id, 'bob', APP, NONCE_A, 1250))).toBe(404); // anderes Konto
    expect(await status(revealNonce(t.db, r.id, 'alice', APP, NONCE_A, 1250))).toBe(0);
    expect(await status(revealNonce(t.db, r.id, 'alice', APP, 'x'.repeat(22), 1300))).toBe(409);
  });

  it('ohne aufgedeckten Zufallswert kann nichts bestätigt (also versiegelt abgelegt) werden', async () => {
    const r = await req();
    await respondRequest(t.db, r.id, 'alice', APP, COM, 1100);
    await submitNonce(t.db, r.id, r.pollSecret, NONCE_N, 1200);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1300))).toBe(409);
    expect((t.raw.prepare('SELECT sealed_amk FROM device_grant').get() as { sealed_amk: string | null }).sealed_amk).toBeNull();
    await revealNonce(t.db, r.id, 'alice', APP, NONCE_A, 1350);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1400))).toBe(0);
  });

  it('Loslassen setzt Verpflichtung und Zufallswerte zurück; das nächste Gerät beginnt neu', async () => {
    const r = await req();
    await answer(r, APP, 1100);
    await releaseRequest(t.db, r.id, 'alice', APP);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1200)).toEqual({ status: 'pending' });
    await respondRequest(t.db, r.id, 'alice', APP2, 'D'.repeat(43), 1250);
    expect(await status(submitNonce(t.db, r.id, r.pollSecret, 'z'.repeat(22), 1260))).toBe(0);
  });
});

describe('QR-Angebot eines entsperrten Geräts (umgekehrte Richtung)', () => {
  const offer = (user = 'alice', now = 1000) => createOffer(t.db, user, APP, now);
  const join = (id: string, now = 1100) => joinOffer(t.db, id, { publicKey: DEV, mac: MAC, userAgent: 'Mozilla/5.0 (Android) Chrome/120', place: 'Wien, AT' }, now);

  it('Ablauf: Angebot, beitreten (ohne Anmeldung), bestätigen, abholen – einmal', async () => {
    const o = await offer();
    expect(o.expiresAt).toBe(1000 + GRANT_TTL_MS);
    expect(await getGrant(t.db, o.id, 'alice', 1050)).toMatchObject({ kind: 'offer', status: 'pending', deviceKey: null, approverKey: APP });
    const j = await join(o.id);
    expect(j.approverKey).toBe(APP); // zum Vergleich mit dem QR-Code
    expect(await getGrant(t.db, o.id, 'alice', 1150)).toMatchObject({ deviceKey: DEV, place: 'Wien, AT' });
    expect((await pollGrant(t.db, o.id, j.pollSecret, 1200)).status).toBe('pending');
    expect(await claimGrant(t.db, o.id, j.pollSecret, 'offer', undefined, 1200)).toBeNull();
    await approveGrant(t.db, o.id, 'alice', { deviceKey: DEV, sealedAmk: 'SEALED' }, 1300);
    expect(await claimGrant(t.db, o.id, j.pollSecret, 'offer', undefined, 1400)).toEqual({ userId: 'alice', sealedAmk: 'SEALED' });
    expect(await claimGrant(t.db, o.id, j.pollSecret, 'offer', undefined, 1500)).toBeNull();
  });

  it('Beitreten braucht den Nachweis (HMAC mit dem Geheimnis aus dem QR-Code); er steht beim Angebot zum Prüfen', async () => {
    const o = await offer();
    expect(await status(joinOffer(t.db, o.id, { publicKey: DEV }, 1100))).toBe(400);
    expect(await status(joinOffer(t.db, o.id, { publicKey: DEV, mac: 'kurz' }, 1100))).toBe(400);
    await join(o.id);
    expect(await getGrant(t.db, o.id, 'alice', 1150)).toMatchObject({ deviceKey: DEV, joinMac: MAC });
  });

  it('Beitreten nur einmal (zweites Gerät: 409) und nur zu Angeboten', async () => {
    const o = await offer();
    await join(o.id);
    expect(await status(join(o.id))).toBe(409);
    const r = await req();
    expect(await status(join(r.id))).toBe(404);
  });

  it('ein anderes Konto sieht und bestätigt das Angebot nicht; fremdes Geheimnis holt keine Sitzung', async () => {
    const o = await offer('alice');
    const j = await join(o.id);
    expect(await status(getGrant(t.db, o.id, 'bob', 1150))).toBe(404);
    expect(await status(approveGrant(t.db, o.id, 'bob', { deviceKey: DEV, sealedAmk: 'S' }, 1200))).toBe(404);
    expect(await status(rejectGrant(t.db, o.id, 'bob', 1200))).toBe(404);
    await approveGrant(t.db, o.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, 1200);
    // Falsches Geheimnis und das Geheimnis eines anderen Angebots: nichts.
    const o2 = await offer('bob');
    const j2 = await join(o2.id);
    expect(await status(claimGrant(t.db, o.id, j2.pollSecret, 'offer', undefined, 1300))).toBe(404);
    expect(await status(claimGrant(t.db, o.id, 'f'.repeat(43), 'offer', undefined, 1300))).toBe(404);
    expect((await claimGrant(t.db, o.id, j.pollSecret, 'offer', undefined, 1300))?.userId).toBe('alice');
    // Eine Anfrage ist kein Angebot und umgekehrt.
    expect(await status(claimGrant(t.db, o2.id, j2.pollSecret, 'request', undefined, 1300))).toBe(404);
  });

  it('bestätigen nur für das beigetretene Gerät; vor dem Beitritt gar nicht', async () => {
    const o = await offer();
    expect(await status(approveGrant(t.db, o.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, 1050))).toBe(409);
    await join(o.id);
    expect(await status(approveGrant(t.db, o.id, 'alice', { deviceKey: 'X'.repeat(43), sealedAmk: 'S' }, 1200))).toBe(409);
    expect(await status(approveGrant(t.db, o.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, 1200))).toBe(0);
    expect(await status(approveGrant(t.db, o.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, 1300))).toBe(409);
  });

  it('abgelehnt: das neue Gerät erfährt es und holt nichts ab', async () => {
    const o = await offer();
    const j = await join(o.id);
    await rejectGrant(t.db, o.id, 'alice', 1200);
    expect(await pollGrant(t.db, o.id, j.pollSecret, 1300)).toEqual({ status: 'rejected' });
    expect(await claimGrant(t.db, o.id, j.pollSecret, 'offer', undefined, 1300)).toBeNull();
  });

  it('abgelaufen: Beitreten 410, Bestätigen 410; Abholen nur kurz nach der Bestätigung', async () => {
    const end = 1000 + GRANT_TTL_MS;
    const o = await offer();
    expect(await status(join(o.id, end))).toBe(410);
    const p = await offer();
    const jp = await join(p.id);
    expect(await status(approveGrant(t.db, p.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, end))).toBe(410);
    expect((await pollGrant(t.db, p.id, jp.pollSecret, end)).status).toBe('expired');
    const q = await offer();
    const jq = await join(q.id);
    await approveGrant(t.db, q.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, end - 1);
    expect(await claimGrant(t.db, q.id, jq.pollSecret, 'offer', undefined, end + CLAIM_GRACE_MS)).toBeNull();
  });
});

describe('Nutzer-Kanal: Ticket', () => {
  it('Einmal-Ticket gehört zum Konto, gilt 60 s und einmal; Bereichs-Tickets taugen hier nicht', async () => {
    const tk = await issueUserTicket(t.db, 'alice', 1000);
    expect(await consumeUserTicket(t.db, tk.ticket, 1010)).toBe('alice');
    expect(await consumeUserTicket(t.db, tk.ticket, 1020)).toBeNull();
    const late = await issueUserTicket(t.db, 'alice', 1000);
    expect(await consumeUserTicket(t.db, late.ticket, 1000 + 60_000)).toBeNull();
    t.raw.prepare("INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, 'x', 'alice', 99999999999999)").run('hash');
    expect(await consumeUserTicket(t.db, 'nope-nope-nope-nope', 1)).toBeNull();
  });
});
