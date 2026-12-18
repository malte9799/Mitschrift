/**
 * Link-Freigaben (Phase 5): Zeilen in D1, Zugriffsprüfung für anonyme Besucher, kurzlebige signierte Tickets und die
 * Nachrichten-Regeln eines Freigabe-Raums. Reine Funktionen (testbar gegen node:sqlite); das Durable Object steht in shareRoom.ts.
 * Der Server sieht nie den Schlüssel einer Freigabe, nur verschlüsselte Bytes und – zum Prüfen eines Bearbeiten-Links – kurz das
 * Schreib-Geheimnis (gespeichert wird nur sein Hash).
 */
import { entitlement } from './billing/entitlement';
import type { ShareRole } from './shareProtocol';
import { rateLimit } from './pairing';
import { HttpError, SUBSCRIPTION_REQUIRED, hashToken, type Db } from './spaces';

export { SHARE_MAX_BYTES, handleShareMessage, type ShareRole } from './shareProtocol';

export const SHARE_ID = /^[A-Za-z0-9_-]{22}$/;
export const SHARE_TICKET_TTL_MS = 60 * 1000;
/** Widerrufene Freigaben bleiben so lange als Zeile stehen (Hinweis „widerrufen“ für Besucher). */
export const REVOKED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** Pro Empfänger-Adresse und Tag: höchstens so viele Einladungsmails insgesamt; je Freigabe und Empfänger nur eine; global ein Tagesdeckel. */
export const INVITE_MAIL_PER_RECIPIENT_DAY = 3;
export const INVITE_MAIL_PER_SHARE_DAY = 1;
export const INVITE_MAIL_GLOBAL_DAY = 500;
const ROTATING = 'Der Schlüssel wird gerade erneuert. Versuche es gleich noch einmal.';
export const SHARE_PAUSED_NOTE = 'Diese Freigabe ist pausiert, weil das Abo des Besitzers abgelaufen ist.';


export type ShareKind = 'note' | 'folder';
/** `invited`: nur eingeladene Personen (mit Konto) · `link_read` / `link_edit`: jeder mit dem Link. */
export type ShareAccess = 'invited' | 'link_read' | 'link_edit';
export type MemberRole = 'viewer' | 'editor';

export interface ShareRow {
  id: string;
  owner_id: string;
  space_id: string | null;
  created_by: string;
  kind: ShareKind;
  access: ShareAccess;
  write_hash: string | null;
  key_version: number;
  needs_rotation: number;
  title_enc: string | null;
  created_at: number;
  revoked_at: number | null;
}

export interface MemberRow {
  share_id: string;
  email: string;
  user_id: string | null;
  role: MemberRole;
  status: 'pending' | 'active';
  sealed_key: string | null;
  key_version: number;
  invited_at: number;
}

/** Wie viele aktive Freigaben ein Konto höchstens hat, und wie viele Personen eine Freigabe. */
export const MAX_SHARES_PER_OWNER = 200;
export const MAX_MEMBERS_PER_SHARE = 50;

const HEX64 = /^[0-9a-f]{64}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const B64 = /^[A-Za-z0-9_-]+$/;
export const normEmail = (e: unknown): string => {
  const v = typeof e === 'string' ? e.trim().toLowerCase() : '';
  if (!v || v.length > 254 || !EMAIL.test(v)) throw new HttpError(400, 'Ungültig: E-Mail-Adresse.');
  return v;
};
const checkSealed = (v: unknown): string => {
  if (typeof v !== 'string' || !v || v.length > 1024 || !B64.test(v)) throw new HttpError(400, 'Ungültig: versiegelter Schlüssel.');
  return v;
};
const checkTitle = (v: unknown): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 4096 || !B64.test(v)) throw new HttpError(400, 'Ungültig: Titel.');
  return v;
};

export async function getShare(db: Db, id: string): Promise<ShareRow | null> {
  return (await db.all<ShareRow>('SELECT * FROM share WHERE id = ?', id))[0] ?? null;
}

/** Die ID gehörte einmal einer Freigabe, die beendet wurde (Grabstein): sie wird nie wieder vergeben. */
export async function isShareGone(db: Db, id: string): Promise<boolean> {
  return (await db.all('SELECT 1 FROM share_gone WHERE id = ?', id)).length > 0;
}

/** Adresse des Kontos, klein geschrieben; leer, solange sie nicht bestätigt ist (Anmeldecode, Anbieter mit bestätigter Adresse oder Adresswechsel per Code bestätigen sie). */
export async function userEmail(db: Db, userId: string): Promise<string> {
  const r = (await db.all<{ email: string }>('SELECT email FROM "user" WHERE id = ? AND emailVerified = 1', userId))[0];
  return (r?.email ?? '').trim().toLowerCase();
}

/** Adresse des Kontos, auch unbestätigt (nur für „das ist deine eigene Adresse“). */
async function ownAddress(db: Db, userId: string): Promise<string> {
  const r = (await db.all<{ email: string }>('SELECT email FROM "user" WHERE id = ?', userId))[0];
  return (r?.email ?? '').trim().toLowerCase();
}

async function requireOwnShare(db: Db, shareId: string, userId: string): Promise<ShareRow> {
  const s = await getShare(db, shareId);
  if (!s && (await isShareGone(db, shareId))) throw new HttpError(410, 'Diese Freigabe wurde beendet.', 'revoked');
  if (!s || s.owner_id !== userId) throw new HttpError(404, 'Diese Freigabe gibt es nicht.');
  if (s.revoked_at) throw new HttpError(410, 'Diese Freigabe wurde beendet.', 'revoked');
  return s;
}

async function requireSubscription(db: Db, userId: string, now: number) {
  if (!(await entitlement(db, userId, now))) throw new HttpError(403, SUBSCRIPTION_REQUIRED, 'subscription_required');
}

function checkAccess(a: unknown): ShareAccess {
  if (a !== 'invited' && a !== 'link_read' && a !== 'link_edit') throw new HttpError(400, 'Ungültig: Zugriff.');
  return a;
}
function checkWriteHash(access: ShareAccess, h: unknown): string | null {
  if (access !== 'link_edit') return null;
  if (typeof h !== 'string' || !HEX64.test(h)) throw new HttpError(400, 'Ungültig: Schreib-Nachweis.');
  return h;
}

/**
 * Legt eine Freigabe an. Das Gerät wählt die ID (steckt im Link). Nötig: ein gültiges Abo des Besitzers. Bei `link_edit` kommt der Hash
 * des Schreib-Geheimnisses mit. Teilen hängt an keinem Bereich: es geht in jedem Vault, mit oder ohne Sync.
 */
export async function createShare(
  db: Db,
  userId: string,
  opts: { id?: unknown; kind?: unknown; access?: unknown; writeHash?: unknown; titleEnc?: unknown },
  now = Date.now(),
): Promise<{ id: string }> {
  await requireSubscription(db, userId, now);
  if (typeof opts.id !== 'string' || !SHARE_ID.test(opts.id)) throw new HttpError(400, 'Ungültig: Freigabe-ID.');
  const kind = opts.kind === 'folder' ? 'folder' : 'note';
  const access = checkAccess(opts.access ?? 'invited');
  const writeHash = checkWriteHash(access, opts.writeHash);
  const active = Number((await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM share WHERE owner_id = ? AND revoked_at IS NULL', userId))[0]?.n ?? 0);
  if (active >= MAX_SHARES_PER_OWNER) throw new HttpError(409, 'Du teilst schon sehr viel. Beende einige Freigaben, bevor du neue erstellst.');
  if ((await getShare(db, opts.id)) || (await isShareGone(db, opts.id))) throw new HttpError(409, 'Diese Freigabe-ID gibt es schon.');
  await db.all('INSERT INTO share (id, owner_id, created_by, kind, access, write_hash, title_enc, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', opts.id, userId, userId, kind, access, writeHash, checkTitle(opts.titleEnc), now);
  return { id: opts.id };
}

/** Link-Zugriff ändern (nur Besitzer). Beim Wechsel zu `invited` rotiert der Client den Schlüssel danach (alter Link tot). */
export async function setShareAccess(db: Db, shareId: string, userId: string, opts: { access?: unknown; writeHash?: unknown }): Promise<{ access: ShareAccess }> {
  const share = await requireOwnShare(db, shareId, userId);
  const access = checkAccess(opts.access);
  const writeHash = checkWriteHash(access, opts.writeHash);
  // Von einem Link-Zugriff zu „nur Eingeladene“: Wer den Link kennt, kennt den Schlüssel. Bis zur Rotation gibt der Server nur dem Besitzer Tickets
  // (sonst liefe die Umstellung ins Leere, wenn das Gerät zwischen beiden Schritten ausfällt).
  const needsRotation = access === 'invited' && share.access !== 'invited';
  await db.all(`UPDATE share SET access = ?, write_hash = ?${needsRotation ? ', needs_rotation = 1' : ''} WHERE id = ?`, access, writeHash, shareId);
  return { access };
}

export async function setShareTitle(db: Db, shareId: string, userId: string, titleEnc: unknown): Promise<void> {
  await requireOwnShare(db, shareId, userId);
  await db.all('UPDATE share SET title_enc = ? WHERE id = ?', checkTitle(titleEnc), shareId);
}

/** Beendet eine Freigabe (nur Besitzer). Der Aufrufer leert danach das Durable Object. Mehrfach aufrufbar. */
export async function revokeShare(db: Db, shareId: string, userId: string, now = Date.now()): Promise<void> {
  const s = await getShare(db, shareId);
  if (!s || s.owner_id !== userId) throw new HttpError(404, 'Diese Freigabe gibt es nicht.');
  if (!s.revoked_at) {
    await db.batch([
      ['INSERT OR IGNORE INTO share_gone (id, deleted_at) VALUES (?, ?)', shareId, now],
      ['UPDATE share SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', now, shareId],
      ['DELETE FROM share_member WHERE share_id = ?', shareId],
    ]);
  }
}

/** Alle Freigaben eines Bereichs (Altbestand), z. B. um ihre Durable Objects zu leeren. */
export async function shareIdsOfSpace(db: Db, spaceId: string): Promise<string[]> {
  return (await db.all<{ id: string }>('SELECT id FROM share WHERE space_id = ?', spaceId)).map((r) => r.id);
}

/** Freigaben, die mit einem Konto verschwinden: die eigenen. */
export async function shareIdsOfAccount(db: Db, userId: string): Promise<string[]> {
  return (await db.all<{ id: string }>('SELECT id FROM share WHERE owner_id = ? OR created_by = ? OR space_id IN (SELECT id FROM space WHERE owner_id = ?)', userId, userId, userId)).map((r) => r.id);
}

/** Freigaben fremder Besitzer, in denen das Konto Mitglied ist (offene Verbindungen schließen, wenn das Konto geht). */
export async function shareIdsOfMember(db: Db, userId: string): Promise<string[]> {
  const email = await userEmail(db, userId);
  return (await db.all<{ share_id: string }>('SELECT share_id FROM share_member WHERE user_id = ? OR (? <> \'\' AND email = ?)', userId, email, email)).map((r) => r.share_id);
}

/** Zeile einer nutzbaren Freigabe; 404 unbekannt, 410 widerrufen. */
export async function requireLiveShare(db: Db, id: string): Promise<ShareRow> {
  const s = await getShare(db, id);
  if (!s && (await isShareGone(db, id))) throw new HttpError(410, 'Dieser Link wurde widerrufen.', 'revoked');
  if (!s) throw new HttpError(404, 'Diesen Link gibt es nicht.', 'not_found');
  if (s.revoked_at) throw new HttpError(410, 'Dieser Link wurde widerrufen.', 'revoked');
  return s;
}

// ---- Personen -----------------------------------------------------------------------------------------------------------

/** Öffentlicher Schlüssel eines Kontos zu einer E-Mail-Adresse; `null`, wenn es kein Konto mit bestätigter Adresse und Schlüsseln gibt. */
export async function accountKeyByEmail(db: Db, email: string): Promise<{ userId: string; name: string; publicKey: string } | null> {
  const r = (
    await db.all<{ id: string; name: string; public_key: string }>('SELECT u.id, u.name, k.public_key FROM "user" u JOIN account_keys k ON k.user_id = u.id WHERE lower(u.email) = ? AND u.emailVerified = 1', email)
  )[0];
  return r ? { userId: r.id, name: r.name, publicKey: r.public_key } : null;
}

/**
 * Nachschlagen für die Einladung: nur Besitzer mit Abo. Verrät nur, ob es ein Konto (mit Schlüsseln) gibt, und dessen öffentlichen Schlüssel.
 * Die Mengenbegrenzung macht der Aufrufer.
 */
export async function lookupInvitee(db: Db, userId: string, emailRaw: unknown, now = Date.now()): Promise<{ exists: boolean; publicKey?: string }> {
  await requireSubscription(db, userId, now);
  const email = normEmail(emailRaw);
  if (email === (await ownAddress(db, userId))) throw new HttpError(400, 'Das ist deine eigene Adresse.');
  const k = await accountKeyByEmail(db, email);
  return k ? { exists: true, publicKey: k.publicKey } : { exists: false };
}

/**
 * Person einladen (nur Besitzer, Abo nötig). Mit `sealedKey` (Konto mit Schlüsseln gefunden) ist sie sofort aktiv, sonst ausstehend –
 * ein Gerät des Besitzers versiegelt den Schlüssel später, sobald es ein Konto gibt. `notify` sagt dem Aufrufer, ob eine Mail rausgehen soll.
 */
export async function inviteMember(
  db: Db,
  shareId: string,
  userId: string,
  opts: { email?: unknown; role?: unknown; sealedKey?: unknown; keyVersion?: unknown },
  now = Date.now(),
): Promise<{ email: string; status: 'pending' | 'active'; accountExists: boolean; notify: boolean }> {
  const share = await requireOwnShare(db, shareId, userId);
  await requireSubscription(db, userId, now);
  const email = normEmail(opts.email);
  if (opts.role !== 'viewer' && opts.role !== 'editor') throw new HttpError(400, 'Ungültig: Rolle.');
  if (email === (await ownAddress(db, userId))) throw new HttpError(400, 'Das ist deine eigene Adresse.');
  const existing = (await db.all<MemberRow>('SELECT * FROM share_member WHERE share_id = ? AND email = ?', shareId, email))[0];
  const count = Number((await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM share_member WHERE share_id = ?', shareId))[0]?.n ?? 0);
  if (!existing && count >= MAX_MEMBERS_PER_SHARE) throw new HttpError(409, 'Diese Freigabe hat schon sehr viele Personen.');
  const acct = await accountKeyByEmail(db, email);
  const sealed = opts.sealedKey === undefined || opts.sealedKey === null ? null : checkSealed(opts.sealedKey);
  if (sealed && !acct) throw new HttpError(400, 'Für diese Adresse gibt es noch kein Konto.');
  // Der Schlüssel wurde mit einer bestimmten Version versiegelt: stimmt sie nicht mehr (Rotation dazwischen), muss das Gerät neu versiegeln.
  if (sealed && opts.keyVersion !== share.key_version) throw new HttpError(409, 'Der Schlüssel wurde inzwischen erneuert.', 'rotated');
  if (sealed && share.needs_rotation) throw new HttpError(409, 'Der Schlüssel wird gerade erneuert.', 'rotated');
  const status = sealed ? 'active' : 'pending';
  // Die Prüfung steht im selben Statement wie das Einfügen: eine Rotation zwischen Lesen und Schreiben verhindert den Eintrag (kein Schlüssel der alten Version).
  const rows = await db.all(
    `INSERT INTO share_member (share_id, email, user_id, role, status, sealed_key, key_version, invited_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM share WHERE id = ? AND revoked_at IS NULL AND key_version = ? AND (? = 0 OR needs_rotation = 0))
     ON CONFLICT(share_id, email) DO UPDATE SET role = excluded.role,
       status = CASE WHEN excluded.status = 'active' THEN 'active' ELSE share_member.status END,
       sealed_key = COALESCE(excluded.sealed_key, share_member.sealed_key),
       user_id = COALESCE(excluded.user_id, share_member.user_id),
       key_version = CASE WHEN excluded.sealed_key IS NOT NULL THEN excluded.key_version ELSE share_member.key_version END
     RETURNING email`,
    shareId,
    email,
    acct?.userId ?? null,
    opts.role,
    status,
    sealed,
    share.key_version,
    now,
    shareId,
    share.key_version,
    sealed ? 1 : 0,
  );
  if (!rows.length) throw new HttpError(409, 'Der Schlüssel wurde inzwischen erneuert.', 'rotated');
  return { email, status, accountExists: !!acct, notify: !existing };
}

/**
 * Darf zu dieser Einladung eine Mail raus? Je Freigabe und Empfänger eine am Tag, je Empfänger höchstens drei am Tag, insgesamt ein Tagesdeckel.
 * Zählt auch dann, wenn die Person zwischendurch entfernt und neu eingeladen wird. Die Schlüssel enthalten nur Hashes, keine Adressen.
 * `false` heißt: keine Mail, die Einladung selbst gilt trotzdem.
 */
export async function allowInviteMail(db: Db, shareId: string, email: string, now = Date.now()): Promise<boolean> {
  const day = 24 * 60 * 60 * 1000;
  const h = await hashToken(email);
  const bump = async (key: string, limit: number) => {
    try {
      await rateLimit(db, key, limit, day, now);
      return true;
    } catch (e) {
      if (e instanceof HttpError && e.status === 429) return false;
      throw e;
    }
  };
  if (!(await bump(`invmail-share:${await hashToken(`${shareId}:${email}`)}`, INVITE_MAIL_PER_SHARE_DAY))) return false;
  if (!(await bump(`invmail-rcpt:${h}`, INVITE_MAIL_PER_RECIPIENT_DAY))) return false;
  return bump('invmail-global', INVITE_MAIL_GLOBAL_DAY);
}

export interface MemberInfo {
  email: string;
  name: string | null;
  role: MemberRole;
  status: 'pending' | 'active';
  /** Öffentlicher Schlüssel des Kontos (bestätigte Adresse), damit ein Gerät des Besitzers versiegeln oder rotieren kann; `null` ohne Konto. */
  publicKey: string | null;
}

export async function listShareMembers(db: Db, shareId: string, userId: string): Promise<{ members: MemberInfo[]; keyVersion: number; needsRotation: boolean; access: ShareAccess; kind: ShareKind }> {
  const share = await requireOwnShare(db, shareId, userId);
  const rows = await db.all<MemberRow>('SELECT * FROM share_member WHERE share_id = ? ORDER BY invited_at', shareId);
  const members: MemberInfo[] = [];
  for (const r of rows) {
    const acct = await accountKeyByEmail(db, r.email);
    members.push({ email: r.email, name: acct?.name ?? null, role: r.role, status: r.status, publicKey: acct?.publicKey ?? null });
  }
  return { members, keyVersion: share.key_version, needsRotation: !!share.needs_rotation, access: share.access, kind: share.kind };
}

/** Besitzer-Gerät versiegelt den Schlüssel für eine ausstehende Person: sie wird aktiv. */
export async function sealMemberKey(db: Db, shareId: string, userId: string, emailRaw: unknown, sealedKey: unknown, keyVersion: unknown): Promise<void> {
  const share = await requireOwnShare(db, shareId, userId);
  const email = normEmail(emailRaw);
  if (keyVersion !== share.key_version) throw new HttpError(409, 'Der Schlüssel wurde inzwischen erneuert.', 'rotated');
  const acct = await accountKeyByEmail(db, email);
  if (!acct) throw new HttpError(400, 'Für diese Adresse gibt es noch kein Konto.');
  if (share.needs_rotation) throw new HttpError(409, 'Der Schlüssel wird gerade erneuert.', 'rotated');
  const sealed = checkSealed(sealedKey);
  const rows = await db.all(
    `UPDATE share_member SET status = 'active', sealed_key = ?, key_version = ?, user_id = ?
      WHERE share_id = ? AND email = ? AND EXISTS (SELECT 1 FROM share WHERE id = ? AND key_version = ? AND needs_rotation = 0) RETURNING email`,
    sealed,
    share.key_version,
    acct.userId,
    shareId,
    email,
    shareId,
    share.key_version,
  );
  if (!rows.length) {
    const still = (await db.all('SELECT 1 FROM share_member WHERE share_id = ? AND email = ?', shareId, email)).length;
    throw still ? new HttpError(409, 'Der Schlüssel wurde inzwischen erneuert.', 'rotated') : new HttpError(404, 'Diese Person gibt es in der Freigabe nicht.');
  }
}

/** `userId` der Person (falls sie ein Konto hat): damit der Worker ihre offenen Verbindungen auf die neue Rolle stellt. */
export async function setMemberRole(db: Db, shareId: string, userId: string, emailRaw: unknown, role: unknown): Promise<{ role: MemberRole; userId: string | null }> {
  await requireOwnShare(db, shareId, userId);
  if (role !== 'viewer' && role !== 'editor') throw new HttpError(400, 'Ungültig: Rolle.');
  const rows = await db.all<{ user_id: string | null }>('UPDATE share_member SET role = ? WHERE share_id = ? AND email = ? RETURNING user_id', role, shareId, normEmail(emailRaw));
  if (!rows.length) throw new HttpError(404, 'Diese Person gibt es in der Freigabe nicht.');
  return { role, userId: rows[0].user_id ?? null };
}

/** Person entfernen: ihr Zugriff endet sofort; der Schlüssel muss danach rotiert werden (`needs_rotation`). */
export async function removeShareMember(db: Db, shareId: string, userId: string, emailRaw: unknown): Promise<{ hadKey: boolean; userId: string | null }> {
  await requireOwnShare(db, shareId, userId);
  const email = normEmail(emailRaw);
  const row = (await db.all<MemberRow>('SELECT * FROM share_member WHERE share_id = ? AND email = ?', shareId, email))[0];
  if (!row) throw new HttpError(404, 'Diese Person gibt es in der Freigabe nicht.');
  const hadKey = row.status === 'active';
  const stmts: [string, ...unknown[]][] = [['DELETE FROM share_member WHERE share_id = ? AND email = ?', shareId, email]];
  if (hadKey) stmts.push(['UPDATE share SET needs_rotation = 1 WHERE id = ?', shareId]);
  await db.batch(stmts);
  return { hadKey, userId: row.user_id ?? null };
}

/**
 * Schlüssel erneuern (nach Entfernen einer Person oder beim Wechsel zu „nur Eingeladene“): Version +1, neuer Schreib-Nachweis, für jede aktive Person
 * ein neu versiegelter Schlüssel. Alte Links tragen die alte Version und liefern danach 410. Der Aufrufer leert danach das Durable Object.
 */
export async function rotateShare(
  db: Db,
  shareId: string,
  userId: string,
  opts: { version?: unknown; writeHash?: unknown; keys?: unknown; titleEnc?: unknown },
): Promise<{ keyVersion: number }> {
  const share = await requireOwnShare(db, shareId, userId);
  if (opts.version !== share.key_version + 1) throw new HttpError(409, 'Die Schlüssel-Version passt nicht.', 'rotated');
  const writeHash = checkWriteHash(share.access, opts.writeHash);
  const keys = Array.isArray(opts.keys) ? (opts.keys as { email?: unknown; sealedKey?: unknown }[]) : [];
  const sealed = new Map<string, string>();
  for (const k of keys) sealed.set(normEmail(k.email), checkSealed(k.sealedKey));
  const active = await db.all<MemberRow>("SELECT * FROM share_member WHERE share_id = ? AND status = 'active'", shareId);
  for (const m of active) if (!sealed.has(m.email)) throw new HttpError(400, `Für ${m.email} fehlt der neue Schlüssel.`);
  const version = share.key_version + 1;
  const stmts: [string, ...unknown[]][] = [['UPDATE share SET key_version = ?, write_hash = ?, needs_rotation = 0, title_enc = ? WHERE id = ? AND key_version = ?', version, writeHash, checkTitle(opts.titleEnc), shareId, share.key_version]];
  // Die Schlüssel der Mitglieder gelten nur, wenn das UPDATE oben gegriffen hat: Version UND Schreib-Nachweis müssen die unseren sein.
  // Hat eine gleichzeitige Rotation gewonnen, bleiben ihre Schlüssel unangetastet (sonst passten Mitglieder-Schlüssel und Freigabe nicht zusammen).
  for (const m of active) {
    stmts.push([
      'UPDATE share_member SET sealed_key = ?, key_version = ? WHERE share_id = ? AND email = ? AND EXISTS (SELECT 1 FROM share WHERE id = ? AND key_version = ? AND write_hash = ?)',
      sealed.get(m.email),
      version,
      shareId,
      m.email,
      shareId,
      version,
      writeHash,
    ]);
  }
  await db.batch(stmts);
  const now = (await db.all<{ key_version: number; write_hash: string | null }>('SELECT key_version, write_hash FROM share WHERE id = ?', shareId))[0];
  if (!now || now.key_version !== version || now.write_hash !== writeHash) throw new HttpError(409, 'Die Schlüssel-Version passt nicht.', 'rotated');
  return { keyVersion: version };
}

export interface SharedWithMe {
  shareId: string;
  kind: ShareKind;
  role: MemberRole;
  status: 'pending' | 'active';
  sealedKey: string | null;
  keyVersion: number;
  titleEnc: string | null;
  ownerName: string;
  ownerEmail: string;
  /** Öffentlicher Schlüssel des Besitzers: damit prüft die Person, dass der versiegelte Schlüssel vom Besitzer stammt. */
  ownerPublicKey: string | null;
  invitedAt: number;
}

const SHARED_SQL = `SELECT m.share_id AS shareId, s.kind AS kind, m.role AS role, m.status AS status, m.sealed_key AS sealedKey, m.key_version AS keyVersion,
       s.title_enc AS titleEnc, o.name AS ownerName, o.email AS ownerEmail, ok.public_key AS ownerPublicKey, m.invited_at AS invitedAt
  FROM share_member m JOIN share s ON s.id = m.share_id JOIN "user" o ON o.id = s.owner_id LEFT JOIN account_keys ok ON ok.user_id = o.id
 WHERE m.email = ? AND s.revoked_at IS NULL`;

/** „Mit mir geteilt“: Freigaben an die E-Mail-Adresse des Kontos. */
export async function sharedWithMe(db: Db, userId: string): Promise<SharedWithMe[]> {
  const email = await userEmail(db, userId);
  if (!email) return [];
  return db.all<SharedWithMe>(`${SHARED_SQL} ORDER BY m.invited_at DESC`, email);
}

export async function sharedWithMeOne(db: Db, userId: string, shareId: string): Promise<SharedWithMe> {
  const email = await userEmail(db, userId);
  const r = email ? (await db.all<SharedWithMe>(`${SHARED_SQL} AND m.share_id = ?`, email, shareId))[0] : undefined;
  if (!r && (await isShareGone(db, shareId))) throw new HttpError(410, 'Diese Freigabe wurde beendet.', 'revoked');
  if (!r) throw new HttpError(404, 'Diese Freigabe gibt es nicht oder sie gilt nicht für dein Konto.');
  return r;
}

/**
 * Rolle für ein Ticket:
 *  - `ownerUserId`: der Besitzer (vermittelnde Geräte): `editor`,
 *  - `memberUserId`: angemeldete eingeladene Person: ihre Rolle (nur mit Schlüssel der aktuellen Version),
 *  - sonst anonym über den Link: bei `invited` verboten; falsche Schlüssel-Version = widerrufen (410); Schreib-Geheimnis → `editor`, sonst `viewer`.
 */
export async function shareRoleFor(
  db: Db,
  share: ShareRow,
  opts: { writeSecret?: unknown; ownerUserId?: string; memberUserId?: string; keyVersion?: unknown },
): Promise<ShareRole> {
  if (opts.ownerUserId) {
    if (opts.ownerUserId !== share.owner_id) throw new HttpError(403, 'Das ist nicht deine Freigabe.');
    return 'editor';
  }
  if (opts.memberUserId) {
    const email = await userEmail(db, opts.memberUserId);
    const m = (email ? await db.all<MemberRow>("SELECT * FROM share_member WHERE share_id = ? AND email = ? AND status = 'active'", share.id, email) : [])[0];
    if (!m) throw new HttpError(403, 'Du bist zu dieser Freigabe nicht eingeladen.', 'not_member');
    // Wer den Schlüssel einer entfernten Person kannte (oder den Link, der gerade ersetzt wird), bekommt bis zur Rotation kein Ticket mehr.
    if (share.needs_rotation) throw new HttpError(409, ROTATING, 'rotated');
    if (m.key_version !== share.key_version) throw new HttpError(409, 'Dein Schlüssel wird gerade erneuert.', 'rotated');
    return m.role === 'editor' ? 'editor' : 'viewer';
  }
  if (share.access === 'invited') throw new HttpError(403, 'Diese Freigabe ist nur für eingeladene Personen.', 'invite_only');
  if (share.needs_rotation) throw new HttpError(409, ROTATING, 'rotated');
  const v = opts.keyVersion === undefined || opts.keyVersion === null ? 1 : Number(opts.keyVersion);
  if (v !== share.key_version) throw new HttpError(410, 'Dieser Link wurde widerrufen.', 'revoked');
  if (opts.writeSecret === undefined || opts.writeSecret === null || opts.writeSecret === '') return 'viewer';
  if (share.access !== 'link_edit' || typeof opts.writeSecret !== 'string' || opts.writeSecret.length > 128 || !share.write_hash) throw new HttpError(403, 'Der Bearbeiten-Link ist nicht gültig.');
  if ((await hashToken(opts.writeSecret)) !== share.write_hash) throw new HttpError(403, 'Der Bearbeiten-Link ist nicht gültig.');
  return 'editor';
}

// ---- Tickets: ohne Speicher, signiert, 60 Sekunden gültig ------------------------------------------------------------------

const b64u = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hmacKey = (secret: string, usage: 'sign' | 'verify') => crypto.subtle.importKey('raw', new TextEncoder().encode(`mitschrift-share-ticket\0${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);

/** Woran ein Ticket gebunden ist: Schlüssel-Version, Zugriffsart, Schreib-Nachweis (Anfang des Hashes) und – bei Besitzer/Mitglied – das Konto. */
export interface TicketBinding {
  v: number;
  a: ShareAccess;
  w?: string;
  /** `o` Besitzer-Gerät · `m` eingeladenes Mitglied · `l` Link. */
  k: 'o' | 'm' | 'l';
  u?: string;
}
export interface ShareTicket extends TicketBinding {
  role: ShareRole;
}

export async function signShareTicket(secret: string, shareId: string, role: ShareRole, now = Date.now(), bind?: TicketBinding): Promise<{ ticket: string; expiresAt: number }> {
  const expiresAt = now + SHARE_TICKET_TTL_MS;
  const body = b64u(new TextEncoder().encode(JSON.stringify({ s: shareId, r: role, e: expiresAt, ...(bind ?? {}) })));
  const sig = b64u(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), new TextEncoder().encode(body))));
  return { ticket: `${body}.${sig}`, expiresAt };
}

/** Inhalt eines gültigen Tickets für genau diese Freigabe, sonst `null`. Ohne Bindung (alte Form) gilt `k: 'l'` mit Version 1. */
export async function verifyShareTicket(secret: string, shareId: string, ticket: string, now = Date.now()): Promise<ShareTicket | null> {
  const [body, sig, extra] = String(ticket).split('.');
  if (!body || !sig || extra !== undefined || ticket.length > 600) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), fromB64u(sig), new TextEncoder().encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64u(body))) as { s?: string; r?: string; e?: number; v?: number; a?: string; w?: string; k?: string; u?: string };
    if (p.s !== shareId || typeof p.e !== 'number' || p.e <= now || (p.r !== 'viewer' && p.r !== 'editor')) return null;
    if (typeof p.v !== 'number' || (p.a !== 'invited' && p.a !== 'link_read' && p.a !== 'link_edit') || (p.k !== 'o' && p.k !== 'm' && p.k !== 'l')) return null;
    return { role: p.r, v: p.v, a: p.a, k: p.k, ...(p.w ? { w: p.w } : {}), ...(p.u ? { u: p.u } : {}) };
  } catch {
    return null;
  }
}

/**
 * Ticket ausstellen: Rolle prüfen (`shareRoleFor`) und Schlüssel-Version, Zugriffsart und Konto in die Signatur binden.
 * Ein Ticket aus der Zeit vor einer Rotation oder Zugriffsänderung gilt danach nicht mehr (`openShareTicket`).
 */
export async function issueShareTicket(
  db: Db,
  secret: string,
  share: ShareRow,
  opts: { writeSecret?: unknown; ownerUserId?: string; memberUserId?: string; keyVersion?: unknown },
  now = Date.now(),
): Promise<{ ticket: string; expiresAt: number; role: ShareRole }> {
  const role = await shareRoleFor(db, share, opts);
  const k = opts.ownerUserId ? 'o' : opts.memberUserId ? 'm' : 'l';
  const w = k === 'l' && role === 'editor' && share.write_hash ? share.write_hash.slice(0, 16) : undefined;
  const bind: TicketBinding = { v: share.key_version, a: share.access, k, ...(w ? { w } : {}), ...(opts.ownerUserId || opts.memberUserId ? { u: opts.ownerUserId ?? opts.memberUserId } : {}) };
  return { ...(await signShareTicket(secret, share.id, role, now, bind)), role };
}

/**
 * Ticket beim Verbinden gegen die aktuelle Zeile prüfen: Version, Zugriffsart, Schreib-Nachweis und Konto müssen noch stimmen, die Mitgliedschaft
 * wird frisch gelesen (Rolle aus der Zeile), und bis zur Rotation bekommt nur der Besitzer Zugang. `null` = abweisen (401, das Gerät holt ein neues Ticket).
 * Zurück kommt die gültige Rolle und das Konto der Verbindung (leer bei Link-Besuchern).
 */
export async function openShareTicket(db: Db, share: ShareRow, t: ShareTicket): Promise<{ role: ShareRole; userId: string; owner: boolean } | null> {
  if (t.v !== share.key_version || t.a !== share.access) return null;
  if (t.k === 'o') return t.u && t.u === share.owner_id ? { role: 'editor', userId: t.u, owner: true } : null;
  if (share.needs_rotation) return null;
  if (t.k === 'm') {
    if (!t.u) return null;
    try {
      const role = await shareRoleFor(db, share, { memberUserId: t.u });
      return { role, userId: t.u, owner: false };
    } catch {
      return null;
    }
  }
  if (share.access === 'invited') return null;
  if (t.role === 'editor' && (share.access !== 'link_edit' || !share.write_hash || t.w !== share.write_hash.slice(0, 16))) return null;
  return { role: t.role, userId: '', owner: false };
}
