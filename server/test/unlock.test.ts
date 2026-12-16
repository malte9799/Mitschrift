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
} from '../src/unlock';
import { addUser, status, testDb } from './testDb';

const DEV = 'D'.repeat(43);
const APP = 'A'.repeat(43);
const APP2 = 'B'.repeat(43);
let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob']) addUser(t.raw, u);
});

const req = (user = 'alice', now = 1000) => createRequest(t.db, user, { publicKey: DEV, userAgent: 'Mozilla/5.0 (iPhone) Safari/605', place: 'Berlin, DE' }, now);

describe('Freigabe-Anfrage eines gesperrten Geräts', () => {
  it('Ablauf: anfragen, übernehmen, bestätigen, abholen – einmal', async () => {
    const r = await req();
    expect(r.expiresAt).toBe(1000 + GRANT_TTL_MS);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1100)).toEqual({ status: 'pending' });
    const open = await listOpenRequests(t.db, 'alice', 1100);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: r.id, deviceKey: DEV, place: 'Berlin, DE', taken: false });
    await respondRequest(t.db, r.id, 'alice', APP, 1200);
    expect((await listOpenRequests(t.db, 'alice', 1200))[0].taken).toBe(true);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1300)).toEqual({ status: 'pending', approverKey: APP });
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
    expect(await status(respondRequest(t.db, r.id, 'bob', APP, 1100))).toBe(404);
    expect(await status(getGrant(t.db, r.id, 'bob', 1100))).toBe(404);
    expect(await status(rejectGrant(t.db, r.id, 'bob', 1100))).toBe(404);
    await respondRequest(t.db, r.id, 'alice', APP, 1100);
    expect(await status(approveGrant(t.db, r.id, 'bob', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1200))).toBe(404);
    // Auch abholen: nur mit Annas Sitzung (und dem Geheimnis).
    await approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1200);
    expect(await status(claimGrant(t.db, r.id, r.pollSecret, 'request', 'bob', 1300))).toBe(404);
    expect(await status(claimGrant(t.db, r.id, 'f'.repeat(43), 'request', 'alice', 1300))).toBe(404);
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1300)).not.toBeNull();
  });

  it('wer zuerst übernimmt, bekommt sie; nach dem Loslassen kann ein anderes Gerät; nur das übernehmende bestätigt', async () => {
    const r = await req();
    await respondRequest(t.db, r.id, 'alice', APP, 1100);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP2, 1150))).toBe(409);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP, 1160))).toBe(0); // dasselbe Gerät darf erneut
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP2, sealedAmk: 'S' }, 1200))).toBe(409);
    await releaseRequest(t.db, r.id, 'alice', APP2); // falscher Schlüssel: nichts passiert
    expect(await status(respondRequest(t.db, r.id, 'alice', APP2, 1250))).toBe(409);
    await releaseRequest(t.db, r.id, 'alice', APP);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP2, 1300))).toBe(0);
  });

  it('bestätigen nur für den gespeicherten Geräteschlüssel (nichts landet bei einem unbekannten Gerät)', async () => {
    const r = await req();
    await respondRequest(t.db, r.id, 'alice', APP, 1100);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: 'X'.repeat(43), approverKey: APP, sealedAmk: 'S' }, 1200))).toBe(409);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, sealedAmk: 'S' }, 1200))).toBe(400); // approverKey fehlt
  });

  it('ablehnen beendet die Anfrage; das neue Gerät sieht „rejected“; danach geht nichts mehr', async () => {
    const r = await req();
    await rejectGrant(t.db, r.id, 'alice', 1100);
    expect(await pollGrant(t.db, r.id, r.pollSecret, 1200)).toEqual({ status: 'rejected' });
    expect(await status(respondRequest(t.db, r.id, 'alice', APP, 1200))).toBe(409);
    expect(await status(approveGrant(t.db, r.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, 1200))).toBe(409);
    expect(await claimGrant(t.db, r.id, r.pollSecret, 'request', 'alice', 1200)).toBeNull();
    expect(await status(rejectGrant(t.db, r.id, 'alice', 1300))).toBe(409);
  });

  it('läuft nach zwei Minuten ab: nichts mehr beantworten; Abholen nur kurz nach der Bestätigung; aufgeräumt wird beim nächsten Anlegen', async () => {
    const r = await req();
    const end = 1000 + GRANT_TTL_MS;
    expect(await listOpenRequests(t.db, 'alice', end)).toHaveLength(0);
    expect(await status(respondRequest(t.db, r.id, 'alice', APP, end))).toBe(409);
    expect(await status(getGrant(t.db, r.id, 'alice', end))).toBe(410);
    expect((await pollGrant(t.db, r.id, r.pollSecret, end)).status).toBe('expired');
    const q = await req('alice', 1000);
    await respondRequest(t.db, q.id, 'alice', APP, 1100);
    await approveGrant(t.db, q.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, end - 1);
    expect(await claimGrant(t.db, q.id, q.pollSecret, 'request', 'alice', end + CLAIM_GRACE_MS)).toBeNull();
    const s = await req('alice', 1000);
    await respondRequest(t.db, s.id, 'alice', APP, 1100);
    await approveGrant(t.db, s.id, 'alice', { deviceKey: DEV, approverKey: APP, sealedAmk: 'S' }, end - 1);
    expect(await claimGrant(t.db, s.id, s.pollSecret, 'request', 'alice', end + 100)).not.toBeNull();
    await req('alice', end + CLAIM_GRACE_MS + 10);
    expect((t.raw.prepare('SELECT count(*) n FROM device_grant').get() as { n: number }).n).toBe(1);
  });

  it('ungültiger Schlüssel wird abgelehnt', async () => {
    expect(await status(createRequest(t.db, 'alice', { publicKey: 'kurz' }))).toBe(400);
  });
});

describe('QR-Angebot eines entsperrten Geräts (umgekehrte Richtung)', () => {
  const offer = (user = 'alice', now = 1000) => createOffer(t.db, user, APP, now);
  const join = (id: string, now = 1100) => joinOffer(t.db, id, { publicKey: DEV, userAgent: 'Mozilla/5.0 (Android) Chrome/120', place: 'Wien, AT' }, now);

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
