import { beforeEach, describe, expect, it } from 'vitest';
import { CLAIM_GRACE_MS, PAIRING_TTL_MS, approvePairing, claimPairing, createPairing, pairingInfo, pollPairing, rateLimit, scanPairing } from '../src/pairing';
import { addUser, status, testDb } from './testDb';

const EPH = 'E'.repeat(43);
const APP = 'A'.repeat(43);
let t: ReturnType<typeof testDb>;
beforeEach(() => {
  t = testDb();
  for (const u of ['alice', 'bob']) addUser(t.raw, u);
});

const start = (now = 1000) => createPairing(t.db, { publicKey: EPH, userAgent: 'Mozilla/5.0 (Macintosh) Chrome/120', place: 'Berlin, DE' }, now);

describe('Kopplung', () => {
  it('Anfrage ist zwei Minuten gültig; zeigt Geräteangaben; abgelaufen: 410', async () => {
    const p = await start();
    expect(p.expiresAt).toBe(1000 + PAIRING_TTL_MS);
    expect(await pairingInfo(t.db, p.requestId, 1000 + 5)).toMatchObject({ publicKey: EPH, place: 'Berlin, DE', status: 'pending' });
    expect(await status(pairingInfo(t.db, p.requestId, 1000 + PAIRING_TTL_MS))).toBe(410);
    expect(await status(pairingInfo(t.db, 'x'.repeat(22)))).toBe(404);
  });

  it('ungültiger Einmal-Schlüssel wird abgelehnt', async () => {
    expect(await status(createPairing(t.db, { publicKey: 'kurz' }))).toBe(400);
  });

  it('kompletter Ablauf: scannen, bestätigen, abholen – und nur einmal', async () => {
    const p = await start();
    expect(await pollPairing(t.db, p.requestId, p.pollSecret, 1100)).toEqual({ status: 'pending' });
    await scanPairing(t.db, p.requestId, 'alice', APP, 1200);
    expect(await pollPairing(t.db, p.requestId, p.pollSecret, 1300)).toEqual({ status: 'scanned', approverKey: APP });
    expect(await claimPairing(t.db, p.requestId, p.pollSecret, 1300)).toBeNull(); // noch nicht bestätigt
    await approvePairing(t.db, p.requestId, 'alice', 'SEALED', 1400);
    expect((await pollPairing(t.db, p.requestId, p.pollSecret, 1500)).status).toBe('approved');
    expect(await claimPairing(t.db, p.requestId, p.pollSecret, 1500)).toEqual({ userId: 'alice', sealedAmk: 'SEALED' });
    // Zweites Abholen scheitert, das Siegel ist weg.
    expect(await claimPairing(t.db, p.requestId, p.pollSecret, 1600)).toBeNull();
    expect((t.raw.prepare('SELECT sealed_amk FROM pairing').get() as { sealed_amk: string | null }).sealed_amk).toBeNull();
  });

  it('falsches pollSecret: wie „gibt es nicht“, auch beim Abholen', async () => {
    const p = await start();
    await scanPairing(t.db, p.requestId, 'alice', APP, 1200);
    await approvePairing(t.db, p.requestId, 'alice', 'SEALED', 1300);
    expect(await status(pollPairing(t.db, p.requestId, 'f'.repeat(43)))).toBe(404);
    expect(await status(claimPairing(t.db, p.requestId, 'f'.repeat(43)))).toBe(404);
    expect(await status(pollPairing(t.db, p.requestId, ''))).toBe(404);
  });

  it('bestätigen darf nur das Konto, das gescannt hat; ohne Scan gar nicht', async () => {
    const p = await start();
    expect(await status(approvePairing(t.db, p.requestId, 'alice', 'S', 1100))).toBe(409);
    await scanPairing(t.db, p.requestId, 'alice', APP, 1200);
    expect(await status(approvePairing(t.db, p.requestId, 'bob', 'S', 1300))).toBe(409);
    // Ein anderes Konto kann die laufende Kopplung auch nicht übernehmen.
    expect(await status(scanPairing(t.db, p.requestId, 'bob', APP, 1300))).toBe(409);
    expect(await status(approvePairing(t.db, p.requestId, 'alice', 'S', 1400))).toBe(0);
    // Doppelt bestätigen: nein.
    expect(await status(approvePairing(t.db, p.requestId, 'alice', 'S2', 1500))).toBe(409);
  });

  it('nach Ablauf: weder scannen noch bestätigen; Abholen nur kurz nach der Bestätigung', async () => {
    const p = await start();
    expect(await status(scanPairing(t.db, p.requestId, 'alice', APP, 1000 + PAIRING_TTL_MS))).toBe(410);
    const q = await start();
    await scanPairing(t.db, q.requestId, 'alice', APP, 1100);
    expect(await status(approvePairing(t.db, q.requestId, 'alice', 'S', 1000 + PAIRING_TTL_MS))).toBe(410);
    const r = await start();
    await scanPairing(t.db, r.requestId, 'alice', APP, 1100);
    await approvePairing(t.db, r.requestId, 'alice', 'S', 1000 + PAIRING_TTL_MS - 1);
    expect(await claimPairing(t.db, r.requestId, r.pollSecret, 1000 + PAIRING_TTL_MS + CLAIM_GRACE_MS)).toBeNull();
    const s = await start();
    await scanPairing(t.db, s.requestId, 'alice', APP, 1100);
    await approvePairing(t.db, s.requestId, 'alice', 'S', 1000 + PAIRING_TTL_MS - 1);
    expect(await claimPairing(t.db, s.requestId, s.pollSecret, 1000 + PAIRING_TTL_MS + 100)).not.toBeNull();
  });

  it('abgelaufene Anfragen werden beim nächsten Anlegen aufgeräumt', async () => {
    await start(0);
    await start(PAIRING_TTL_MS + CLAIM_GRACE_MS + 10);
    expect((t.raw.prepare('SELECT count(*) n FROM pairing').get() as { n: number }).n).toBe(1);
  });
});

describe('Mengenbegrenzung', () => {
  it('begrenzt je Schlüssel und Zeitfenster, danach wieder frei', async () => {
    for (let i = 0; i < 3; i++) expect(await status(rateLimit(t.db, 'ip:1', 3, 1000, 100 + i))).toBe(0);
    expect(await status(rateLimit(t.db, 'ip:1', 3, 1000, 200))).toBe(429);
    expect(await status(rateLimit(t.db, 'ip:2', 3, 1000, 200))).toBe(0);
    expect(await status(rateLimit(t.db, 'ip:1', 3, 1000, 100 + 1000))).toBe(0);
  });
});
