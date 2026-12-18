/**
 * QR-Kopplung („Gerät koppeln“): Ein neues Gerät erzeugt ein Einmal-Schlüsselpaar und fragt eine Kopplung an. Ein angemeldetes,
 * entsperrtes Gerät scannt den QR-Code, zeigt „Neues Gerät anmelden?“ samt Abgleichscode und bestätigt: Es legt den Konto-Schlüssel,
 * versiegelt für den Einmal-Schlüssel, am Server ab. Das neue Gerät holt per `pollSecret` Sitzung und Schlüssel ab.
 * Reine Funktionen über `Db` (testbar gegen node:sqlite); die Sitzung stellt das Better-Auth-Plugin in `auth.ts` aus.
 */
import { HttpError, checkB64, hashToken, randomToken, type Db } from './spaces';

export const PAIRING_TTL_MS = 2 * 60 * 1000;
/** Nach der Bestätigung darf das neue Gerät noch kurz abholen, auch wenn die zwei Minuten gerade um sind. */
export const CLAIM_GRACE_MS = 60 * 1000;

export type PairingStatus = 'pending' | 'scanned' | 'approved' | 'claimed';

interface Row {
  id: string;
  poll_hash: string;
  device_key: string;
  user_agent: string | null;
  place: string | null;
  expires_at: number;
  status: PairingStatus;
  approver_id: string | null;
  approver_key: string | null;
  sealed_amk: string | null;
}

/** So lange bleibt eine Zähler-Zeile höchstens liegen (Aufräumen: täglicher Lauf in src/retention.ts; die Fenster sind höchstens eine Stunde lang). */
export const RATE_LIMIT_KEEP_MS = 24 * 60 * 60 * 1000;

/** Mengenbegrenzung: höchstens `limit` Aufrufe je Schlüssel (z. B. IP) und Zeitfenster. Wirft 429. */
export async function rateLimit(db: Db, key: string, limit: number, windowMs: number, now = Date.now()): Promise<void> {
  const rows = await db.all<{ count: number }>(
    `INSERT INTO rate_limit (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN ? - window_start >= ? THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END
     RETURNING count`,
    key,
    now,
    now,
    windowMs,
    now,
    windowMs,
    now,
  );
  if ((rows[0]?.count ?? 1) > limit) throw new HttpError(429, 'Zu viele Anfragen. Bitte warte einen Moment.');
}

export async function createPairing(
  db: Db,
  dev: { publicKey: unknown; userAgent?: string | null; place?: string | null },
  now = Date.now(),
): Promise<{ requestId: string; pollSecret: string; expiresAt: number }> {
  const publicKey = checkB64(dev.publicKey, 'öffentlicher Schlüssel', 64, 43);
  await db.all('DELETE FROM pairing WHERE expires_at + ? <= ?', CLAIM_GRACE_MS, now);
  const requestId = randomToken(16);
  const pollSecret = randomToken(32);
  const expiresAt = now + PAIRING_TTL_MS;
  await db.all(
    'INSERT INTO pairing (id, poll_hash, device_key, user_agent, place, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    requestId,
    await hashToken(pollSecret),
    publicKey,
    (dev.userAgent ?? '').slice(0, 300) || null,
    (dev.place ?? '').slice(0, 100) || null,
    now,
    expiresAt,
  );
  return { requestId, pollSecret, expiresAt };
}

async function load(db: Db, id: string): Promise<Row> {
  if (typeof id !== 'string' || id.length < 16 || id.length > 64) throw new HttpError(404, 'Diese Kopplung gibt es nicht.');
  const r = (await db.all<Row>('SELECT * FROM pairing WHERE id = ?', id))[0];
  if (!r) throw new HttpError(404, 'Diese Kopplung gibt es nicht.');
  return r;
}

export interface PairingInfo {
  publicKey: string;
  userAgent: string | null;
  place: string | null;
  status: PairingStatus;
  expiresAt: number;
}

const info = (r: Row): PairingInfo => ({ publicKey: r.device_key, userAgent: r.user_agent, place: r.place, status: r.status, expiresAt: r.expires_at });

/** Für das angemeldete Gerät, das scannt: Angaben zum neuen Gerät. */
export async function pairingInfo(db: Db, id: string, now = Date.now()): Promise<PairingInfo> {
  const r = await load(db, id);
  if (r.expires_at <= now) throw new HttpError(410, 'Die Kopplung ist abgelaufen. Erzeuge am neuen Gerät einen neuen QR-Code.');
  return info(r);
}

/** Das scannende Gerät meldet sich mit seinem Einmal-Schlüssel (für den Abgleichscode auf beiden Bildschirmen). */
export async function scanPairing(db: Db, id: string, userId: string, approverKey: unknown, now = Date.now()): Promise<PairingInfo> {
  const key = checkB64(approverKey, 'Schlüssel', 64, 43);
  const r = await load(db, id);
  if (r.expires_at <= now) throw new HttpError(410, 'Die Kopplung ist abgelaufen. Erzeuge am neuen Gerät einen neuen QR-Code.');
  // Wer schon scannt, wird nicht von einem anderen Konto überschrieben (sonst könnte ein Fremder die Anfrage kapern).
  const rows = await db.all<Row>(
    "UPDATE pairing SET status = 'scanned', approver_id = ?, approver_key = ? WHERE id = ? AND expires_at > ? AND (status = 'pending' OR (status = 'scanned' AND approver_id = ?)) RETURNING *",
    userId,
    key,
    id,
    now,
    userId,
  );
  if (!rows[0]) throw new HttpError(409, 'Diese Kopplung wird schon von einem anderen Konto bearbeitet oder ist erledigt.');
  return info(rows[0]);
}

/** Nur das Konto, das gescannt hat, bestätigt – und nur einmal. `sealedAmk`: Konto-Schlüssel, versiegelt für den Einmal-Schlüssel des neuen Geräts. */
export async function approvePairing(db: Db, id: string, userId: string, sealedAmk: unknown, now = Date.now()): Promise<void> {
  const sealed = checkB64(sealedAmk, 'Schlüssel', 512);
  const r = await load(db, id);
  if (r.expires_at <= now) throw new HttpError(410, 'Die Kopplung ist abgelaufen. Erzeuge am neuen Gerät einen neuen QR-Code.');
  const rows = await db.all(
    "UPDATE pairing SET status = 'approved', sealed_amk = ? WHERE id = ? AND status = 'scanned' AND approver_id = ? AND expires_at > ? RETURNING id",
    sealed,
    id,
    userId,
    now,
  );
  if (!rows.length) throw new HttpError(409, 'Diese Kopplung wartet nicht auf deine Bestätigung.');
}

/** Stand für das neue Gerät (mit `pollSecret`). Falsches Geheimnis sieht aus wie „gibt es nicht“. */
export async function pollPairing(db: Db, id: string, pollSecret: string, now = Date.now()): Promise<{ status: PairingStatus | 'expired'; approverKey?: string }> {
  const r = await authorize(db, id, pollSecret);
  const grace = r.status === 'approved' ? CLAIM_GRACE_MS : 0;
  if (r.expires_at + grace <= now) return { status: 'expired' };
  return { status: r.status, ...(r.approver_key && r.status !== 'pending' ? { approverKey: r.approver_key } : {}) };
}

async function authorize(db: Db, id: string, pollSecret: string): Promise<Row> {
  const r = await load(db, id);
  if (typeof pollSecret !== 'string' || pollSecret.length < 16 || (await hashToken(pollSecret)) !== r.poll_hash) throw new HttpError(404, 'Diese Kopplung gibt es nicht.');
  return r;
}

/**
 * Abholen (einmal): Konto und versiegelter Konto-Schlüssel. Danach stellt der Aufrufer die Sitzung aus.
 * `null`, wenn noch nicht bestätigt, abgelaufen oder schon abgeholt.
 */
export async function claimPairing(db: Db, id: string, pollSecret: string, now = Date.now()): Promise<{ userId: string; sealedAmk: string } | null> {
  const r = await authorize(db, id, pollSecret);
  // Erst atomar abholen (Status wechseln und das Siegel im selben Schritt lesen), dann das Siegel löschen: so geht bei einer
  // Bestätigung zwischen Lesen und Abholen nichts verloren.
  const rows = await db.all<{ approver_id: string; sealed_amk: string | null }>(
    "UPDATE pairing SET status = 'claimed' WHERE id = ? AND status = 'approved' AND expires_at + ? > ? RETURNING approver_id, sealed_amk",
    r.id,
    CLAIM_GRACE_MS,
    now,
  );
  if (!rows[0]) return null;
  await db.all('UPDATE pairing SET sealed_amk = NULL WHERE id = ?', r.id);
  return { userId: rows[0].approver_id, sealedAmk: rows[0].sealed_amk ?? '' };
}
