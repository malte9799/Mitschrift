/**
 * Entsperren ohne Wiederherstellungsschlüssel (Phase 2b): Freigabe-Anfragen zwischen Geräten desselben Kontos.
 * Zwei Richtungen, eine Tabelle (`device_grant`), immer an ein Konto gebunden:
 *  - `request`: ein gesperrtes, angemeldetes Gerät fragt (Einmal-Schlüssel); ein entsperrtes Gerät desselben Kontos beantwortet.
 *  - `offer`: ein entsperrtes Gerät zeigt einen QR-Code; das neue (nicht angemeldete) Gerät tritt bei, das entsperrte bestätigt.
 * Zwei Minuten gültig, einmal nutzbar; der Server sieht nur Einmal-Schlüssel und den Konto-Schlüssel versiegelt.
 * Reine Funktionen über `Db` (testbar gegen node:sqlite); die Sitzung für „offer“ stellt das Better-Auth-Plugin in `auth.ts` aus.
 */
import { CLAIM_GRACE_MS, PAIRING_TTL_MS } from './pairing';
import { HttpError, checkB64, hashToken, randomToken, type Db } from './spaces';

export const GRANT_TTL_MS = PAIRING_TTL_MS;
export type GrantKind = 'request' | 'offer';
export type GrantStatus = 'pending' | 'approved' | 'rejected' | 'claimed';

interface Row {
  id: string;
  kind: GrantKind;
  user_id: string;
  poll_hash: string | null;
  device_key: string | null;
  approver_key: string | null;
  user_agent: string | null;
  place: string | null;
  expires_at: number;
  status: GrantStatus;
  sealed_amk: string | null;
  approver_commit: string | null;
  device_nonce: string | null;
  approver_nonce: string | null;
  join_mac: string | null;
}

const GONE = 'Diese Anfrage gibt es nicht (mehr).';
const EXPIRED = 'Die Anfrage ist abgelaufen.';

async function sweep(db: Db, now: number) {
  await db.all('DELETE FROM device_grant WHERE expires_at + ? <= ?', CLAIM_GRACE_MS, now);
}

const clip = (s: string | null | undefined, n: number) => (s ?? '').slice(0, n) || null;

async function load(db: Db, id: string): Promise<Row> {
  if (typeof id !== 'string' || id.length < 16 || id.length > 64) throw new HttpError(404, GONE);
  const r = (await db.all<Row>('SELECT * FROM device_grant WHERE id = ?', id))[0];
  if (!r) throw new HttpError(404, GONE);
  return r;
}

/** Nur das Konto, dem die Anfrage gehört, sieht oder ändert sie. Fremde Konten bekommen „gibt es nicht“. */
async function loadOwn(db: Db, id: string, userId: string): Promise<Row> {
  const r = await load(db, id);
  if (r.user_id !== userId) throw new HttpError(404, GONE);
  return r;
}

export interface GrantInfo {
  id: string;
  kind: GrantKind;
  status: GrantStatus;
  deviceKey: string | null;
  approverKey: string | null;
  /** Anfrage: Zufallswert des anfragenden Geräts (erst nach der Verpflichtung des beantwortenden). */
  deviceNonce: string | null;
  /** Angebot: Nachweis des beigetretenen Geräts (HMAC mit dem Geheimnis aus dem QR-Code). */
  joinMac: string | null;
  userAgent: string | null;
  place: string | null;
  expiresAt: number;
}

const info = (r: Row): GrantInfo => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  deviceKey: r.device_key,
  approverKey: r.approver_key,
  deviceNonce: r.device_nonce,
  joinMac: r.join_mac,
  userAgent: r.user_agent,
  place: r.place,
  expiresAt: r.expires_at,
});

// ---- Anfrage eines gesperrten Geräts ------------------------------------------------------------------------------------

export async function createRequest(
  db: Db,
  userId: string,
  dev: { publicKey: unknown; userAgent?: string | null; place?: string | null },
  now = Date.now(),
): Promise<{ id: string; pollSecret: string; expiresAt: number }> {
  const publicKey = checkB64(dev.publicKey, 'öffentlicher Schlüssel', 64, 43);
  await sweep(db, now);
  const id = randomToken(16);
  const pollSecret = randomToken(32);
  const expiresAt = now + GRANT_TTL_MS;
  await db.all(
    "INSERT INTO device_grant (id, kind, user_id, poll_hash, device_key, user_agent, place, created_at, expires_at) VALUES (?, 'request', ?, ?, ?, ?, ?, ?, ?)",
    id,
    userId,
    await hashToken(pollSecret),
    publicKey,
    clip(dev.userAgent, 300),
    clip(dev.place, 100),
    now,
    expiresAt,
  );
  return { id, pollSecret, expiresAt };
}

/** Offene Anfragen des Kontos (ohne die abgelaufenen). `taken`: ein Gerät beantwortet sie gerade. */
export async function listOpenRequests(db: Db, userId: string, now = Date.now()): Promise<(GrantInfo & { taken: boolean })[]> {
  const rows = await db.all<Row>("SELECT * FROM device_grant WHERE user_id = ? AND kind = 'request' AND status = 'pending' AND expires_at > ? ORDER BY created_at", userId, now);
  return rows.map((r) => ({ ...info(r), approverKey: null, taken: r.approver_key !== null }));
}

/**
 * Ein entsperrtes Gerät übernimmt die Anfrage (wer zuerst kommt) und legt seine Verpflichtung ab: `commit` = H(Schlüssel A, Schlüssel N, Zufallswert A),
 * gebildet mit dem Schlüssel des anfragenden Geräts, wie dieses Gerät ihn sieht. Der Zufallswert selbst folgt erst in `revealNonce`.
 */
export async function respondRequest(db: Db, id: string, userId: string, approverKey: unknown, commit: unknown, now = Date.now()): Promise<GrantInfo> {
  const key = checkB64(approverKey, 'Schlüssel', 64, 43);
  const com = checkB64(commit, 'Verpflichtung', 64, 43);
  await loadOwn(db, id, userId);
  const rows = await db.all<Row>(
    "UPDATE device_grant SET approver_key = ?, approver_commit = ? WHERE id = ? AND user_id = ? AND kind = 'request' AND status = 'pending' AND expires_at > ? AND (approver_key IS NULL OR approver_key = ?) RETURNING *",
    key,
    com,
    id,
    userId,
    now,
    key,
  );
  if (!rows[0]) throw new HttpError(409, 'Diese Anfrage wird schon auf einem anderen Gerät beantwortet oder ist erledigt.');
  return info(rows[0]);
}

/** Gerät lässt die Anfrage wieder los (Dialog geschlossen), damit ein anderes sie übernehmen kann; die Werte der Prüfung beginnen neu. */
export async function releaseRequest(db: Db, id: string, userId: string, approverKey: unknown): Promise<void> {
  const key = checkB64(approverKey, 'Schlüssel', 64, 43);
  await db.all(
    "UPDATE device_grant SET approver_key = NULL, approver_commit = NULL, device_nonce = NULL, approver_nonce = NULL WHERE id = ? AND user_id = ? AND kind = 'request' AND status = 'pending' AND approver_key = ?",
    id,
    userId,
    key,
  );
}

/**
 * Das anfragende Gerät nennt seinen Zufallswert – erst, nachdem eine Verpflichtung vorliegt, und nur einmal je Verpflichtung (mit `pollSecret`).
 * So muss ein Angreifer in der Mitte seine Werte festlegen, bevor er die der Gegenseite kennt.
 */
export async function submitNonce(db: Db, id: string, pollSecret: string, nonce: unknown, now = Date.now()): Promise<void> {
  const n = checkB64(nonce, 'Zufallswert', 64, 22);
  const r = await authorize(db, id, pollSecret);
  const rows = await db.all(
    "UPDATE device_grant SET device_nonce = ? WHERE id = ? AND kind = 'request' AND status = 'pending' AND expires_at > ? AND approver_commit IS NOT NULL AND device_nonce IS NULL RETURNING id",
    n,
    r.id,
    now,
  );
  if (!rows.length) throw new HttpError(409, 'Der Zufallswert wird jetzt nicht erwartet.');
}

/** Das beantwortende Gerät deckt seinen Zufallswert auf – erst, wenn der des anfragenden Geräts da ist. */
export async function revealNonce(db: Db, id: string, userId: string, approverKey: unknown, nonce: unknown, now = Date.now()): Promise<void> {
  const key = checkB64(approverKey, 'Schlüssel', 64, 43);
  const n = checkB64(nonce, 'Zufallswert', 64, 22);
  await loadOwn(db, id, userId);
  const rows = await db.all(
    "UPDATE device_grant SET approver_nonce = ? WHERE id = ? AND user_id = ? AND kind = 'request' AND status = 'pending' AND expires_at > ? AND approver_key = ? AND device_nonce IS NOT NULL AND approver_nonce IS NULL RETURNING id",
    n,
    id,
    userId,
    now,
    key,
  );
  if (!rows.length) throw new HttpError(409, 'Der Zufallswert wird jetzt nicht erwartet.');
}

// ---- Angebot (QR-Code) eines entsperrten Geräts ---------------------------------------------------------------------------

export async function createOffer(db: Db, userId: string, approverKey: unknown, now = Date.now()): Promise<{ id: string; expiresAt: number }> {
  const key = checkB64(approverKey, 'Schlüssel', 64, 43);
  await sweep(db, now);
  const id = randomToken(16);
  const expiresAt = now + GRANT_TTL_MS;
  await db.all("INSERT INTO device_grant (id, kind, user_id, approver_key, created_at, expires_at) VALUES (?, 'offer', ?, ?, ?, ?)", id, userId, key, now, expiresAt);
  return { id, expiresAt };
}

/** Das neue Gerät (ohne Anmeldung) tritt dem Angebot bei – nur einmal. Gibt `pollSecret` und den Schlüssel des Angebots zurück (zum Vergleich mit dem QR-Code). */
export async function joinOffer(
  db: Db,
  id: string,
  dev: { publicKey: unknown; mac: unknown; userAgent?: string | null; place?: string | null },
  now = Date.now(),
): Promise<{ pollSecret: string; approverKey: string; expiresAt: number; userId: string }> {
  const key = checkB64(dev.publicKey, 'öffentlicher Schlüssel', 64, 43);
  // Nachweis HMAC(Geheimnis aus dem QR-Code, Schlüssel): Der Server kann ihn nicht prüfen, das tut das zeigende Gerät.
  const mac = checkB64(dev.mac, 'Nachweis', 64, 43);
  const r = await load(db, id);
  if (r.kind !== 'offer') throw new HttpError(404, GONE);
  if (r.expires_at <= now) throw new HttpError(410, EXPIRED);
  const pollSecret = randomToken(32);
  const rows = await db.all<Row>(
    "UPDATE device_grant SET device_key = ?, join_mac = ?, poll_hash = ?, user_agent = ?, place = ? WHERE id = ? AND kind = 'offer' AND device_key IS NULL AND status = 'pending' AND expires_at > ? RETURNING *",
    key,
    mac,
    await hashToken(pollSecret),
    clip(dev.userAgent, 300),
    clip(dev.place, 100),
    id,
    now,
  );
  if (!rows[0]) throw new HttpError(409, 'Dieser QR-Code wurde schon benutzt. Erzeuge am anderen Gerät einen neuen.');
  return { pollSecret, approverKey: rows[0].approver_key ?? '', expiresAt: r.expires_at, userId: r.user_id };
}

// ---- gemeinsam -------------------------------------------------------------------------------------------------------

/** Das Konto sieht den Stand (Angebot: ob ein Gerät beigetreten ist, samt Angaben und Schlüssel). */
export async function getGrant(db: Db, id: string, userId: string, now = Date.now()): Promise<GrantInfo> {
  const r = await loadOwn(db, id, userId);
  if (r.expires_at <= now && r.status === 'pending') throw new HttpError(410, EXPIRED);
  return info(r);
}

/**
 * Bestätigen: Der Konto-Schlüssel, versiegelt für `deviceKey` (muss der gespeicherte sein – so landet nichts bei einem Gerät,
 * das man nicht gesehen hat). Anfrage: nur das Gerät, dessen Schlüssel den Abgleichscode lieferte (`approverKey`).
 */
export async function approveGrant(db: Db, id: string, userId: string, body: { deviceKey: unknown; approverKey?: unknown; sealedAmk: unknown }, now = Date.now()): Promise<GrantKind> {
  const sealed = checkB64(body.sealedAmk, 'Schlüssel', 512);
  const deviceKey = checkB64(body.deviceKey, 'Schlüssel', 64, 43);
  const r = await loadOwn(db, id, userId);
  if (r.expires_at <= now) throw new HttpError(410, EXPIRED);
  const mine = r.kind === 'request' ? checkB64(body.approverKey, 'Schlüssel', 64, 43) : null;
  const rows = await db.all(
    "UPDATE device_grant SET status = 'approved', sealed_amk = ? WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ? AND device_key = ? AND (kind = 'offer' OR (approver_key = ? AND approver_nonce IS NOT NULL)) RETURNING id",
    sealed,
    id,
    userId,
    now,
    deviceKey,
    mine,
  );
  if (!rows.length) throw new HttpError(409, 'Diese Anfrage wartet nicht auf deine Bestätigung.');
  return r.kind;
}

export async function rejectGrant(db: Db, id: string, userId: string, now = Date.now()): Promise<GrantKind> {
  const r = await loadOwn(db, id, userId);
  const rows = await db.all("UPDATE device_grant SET status = 'rejected', sealed_amk = NULL WHERE id = ? AND user_id = ? AND status = 'pending' AND expires_at > ? RETURNING id", id, userId, now);
  if (!rows.length) throw new HttpError(409, 'Diese Anfrage ist schon erledigt oder abgelaufen.');
  return r.kind;
}

async function authorize(db: Db, id: string, pollSecret: string): Promise<Row> {
  const r = await load(db, id);
  if (!r.poll_hash || typeof pollSecret !== 'string' || pollSecret.length < 16 || (await hashToken(pollSecret)) !== r.poll_hash) throw new HttpError(404, GONE);
  return r;
}

export type PollResult = { status: GrantStatus | 'expired'; approverKey?: string; approverCommit?: string; approverNonce?: string };

/** Stand für das neue Gerät (mit `pollSecret`; falsches Geheimnis sieht aus wie „gibt es nicht“). */
export async function pollGrant(db: Db, id: string, pollSecret: string, now = Date.now()): Promise<PollResult> {
  const r = await authorize(db, id, pollSecret);
  const grace = r.status === 'approved' ? CLAIM_GRACE_MS : 0;
  if (r.status === 'rejected') return { status: 'rejected' };
  if (r.status === 'claimed') return { status: 'expired' };
  if (r.expires_at + grace <= now) return { status: 'expired' };
  return {
    status: r.status,
    ...(r.approver_key ? { approverKey: r.approver_key } : {}),
    ...(r.approver_commit ? { approverCommit: r.approver_commit } : {}),
    ...(r.approver_nonce ? { approverNonce: r.approver_nonce } : {}),
  };
}

/**
 * Abholen (einmal): Konto und versiegelter Konto-Schlüssel. `userId` (bei „request“ die angemeldete Sitzung) muss zum Konto passen.
 * `null`, wenn noch nicht bestätigt, abgelaufen, abgelehnt oder schon abgeholt.
 */
export async function claimGrant(db: Db, id: string, pollSecret: string, kind: GrantKind, userId?: string, now = Date.now()): Promise<{ userId: string; sealedAmk: string } | null> {
  const r = await authorize(db, id, pollSecret);
  if (r.kind !== kind || (userId !== undefined && r.user_id !== userId)) throw new HttpError(404, GONE);
  // Atomar abholen und das Siegel im selben Schritt lesen, erst danach löschen (sonst geht es bei einer Bestätigung dazwischen verloren).
  const rows = await db.all<{ user_id: string; sealed_amk: string | null }>(
    "UPDATE device_grant SET status = 'claimed' WHERE id = ? AND status = 'approved' AND expires_at + ? > ? RETURNING user_id, sealed_amk",
    r.id,
    CLAIM_GRACE_MS,
    now,
  );
  if (!rows[0]) return null;
  await db.all('UPDATE device_grant SET sealed_amk = NULL WHERE id = ?', r.id);
  return { userId: rows[0].user_id, sealedAmk: rows[0].sealed_amk ?? '' };
}

/** Einmal-Ticket für den Nutzer-Kanal (WebSocket). Eigener Bereichsname in `ws_ticket`, kollidiert nicht mit echten Bereichen. */
export const USER_CHANNEL = 'user-channel';

export async function issueUserTicket(db: Db, userId: string, now = Date.now()): Promise<{ ticket: string; expiresAt: number }> {
  await db.all('DELETE FROM ws_ticket WHERE expires_at <= ?', now);
  const ticket = randomToken(32);
  const expiresAt = now + 60 * 1000;
  await db.all('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, ?)', await hashToken(ticket), USER_CHANNEL, userId, expiresAt);
  return { ticket, expiresAt };
}

export async function consumeUserTicket(db: Db, ticket: string, now = Date.now()): Promise<string | null> {
  if (typeof ticket !== 'string' || ticket.length < 16 || ticket.length > 128) return null;
  const rows = await db.all<{ space_id: string; user_id: string; expires_at: number }>('DELETE FROM ws_ticket WHERE token_hash = ? RETURNING space_id, user_id, expires_at', await hashToken(ticket));
  const t = rows[0];
  return t && t.space_id === USER_CHANNEL && t.expires_at > now ? t.user_id : null;
}

/** Konto, dem die Anfrage gehört (für Hinweise an dessen Geräte). */
export async function grantOwner(db: Db, id: string): Promise<string | null> {
  return (await db.all<{ user_id: string }>('SELECT user_id FROM device_grant WHERE id = ?', id))[0]?.user_id ?? null;
}
