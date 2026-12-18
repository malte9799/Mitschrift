/**
 * Bereiche, Mitgliedschaft, Einladungen, WebSocket-Tickets und Kontolöschung (D1).
 * Reine Funktionen über `Db`, damit sie sich gegen node:sqlite testen lassen.
 */

import { entitlement } from './billing/entitlement';

export type Role = 'owner' | 'editor' | 'viewer';
export type InviteRole = 'editor' | 'viewer';
/** `pending_key`: Einladung angenommen, aber noch kein Bereichs-Schlüssel für dieses Mitglied hinterlegt. */
export type MemberStatus = 'active' | 'pending_key';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const TICKET_TTL_MS = 60 * 1000;

export interface Db {
  /** Führt eine Abfrage aus und liefert die Zeilen (auch bei `… RETURNING`). */
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  /** Mehrere Anweisungen als Einheit (D1 `batch`, im Test eine Transaktion). */
  batch(statements: [sql: string, ...params: unknown[]][]): Promise<void>;
}

export function d1Db(d1: D1Database): Db {
  return {
    async all(sql, ...params) {
      const r = await d1.prepare(sql).bind(...params).all();
      return r.results as never;
    },
    async batch(statements) {
      await d1.batch(statements.map(([sql, ...p]) => d1.prepare(sql).bind(...p)));
    },
  };
}

/** Fehler mit HTTP-Status für den Router. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Maschinenlesbarer Grund für den Client (z. B. `subscription_required`). */
    public code?: string,
  ) {
    super(message);
  }
}

/** Der verschlüsselte Vault-Name ist kurz (Name + Nonce + Tag in Base64url). */
export const NAME_MAX = 1024;

export const canWrite = (role: Role) => role === 'owner' || role === 'editor';

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function hashToken(token: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const SUBSCRIPTION_REQUIRED = 'Zum Teilen und Syncen eigener Notizen brauchst du ein Abo. In Notizen und Ordner, die andere mit dir teilen, kannst du ohne Abo mitarbeiten.';

/** Darf der Nutzer einen eigenen Bereich anlegen oder andere einladen? Nur mit Abo; Mitarbeiten in eingeladenen Bereichen bleibt frei. */
export async function canCreateSpace(db: Db, userId: string, now = Date.now()): Promise<boolean> {
  return entitlement(db, userId, now);
}

/** Base64url-Wert von der Gegenseite prüfen (Zeichen und Länge); der Server kann ohnehin nicht prüfen, was darin steckt. */
export function checkB64(value: unknown, what: string, max = 4096, min = 1): string {
  if (typeof value !== 'string' || value.length < min || value.length > max || !/^[A-Za-z0-9_-]+$/.test(value)) throw new HttpError(400, `Ungültig: ${what}.`);
  return value;
}

/**
 * Legt den Bereich an. `wrappedKey`: das Bereichs-Geheimnis Version 1, verpackt für den öffentlichen Schlüssel des Besitzers.
 * Die Bereichs-ID wählt das Gerät (steckt im Verpacken), der Server prüft nur die Form; eine vergebene ID wird abgelehnt.
 */
export async function createSpace(db: Db, userId: string, opts: { id?: unknown; wrappedKey?: unknown; nameEnc?: unknown } = {}, now = Date.now()): Promise<{ id: string }> {
  if (!(await canCreateSpace(db, userId, now))) throw new HttpError(403, SUBSCRIPTION_REQUIRED, 'subscription_required');
  const wrapped = opts.wrappedKey === undefined ? undefined : checkB64(opts.wrappedKey, 'Schlüssel');
  const nameEnc = opts.nameEnc === undefined || opts.nameEnc === null ? null : checkB64(opts.nameEnc, 'Name', NAME_MAX);
  const id = opts.id === undefined ? randomToken(16) : checkB64(opts.id, 'Bereichs-ID', 22, 22);
  if ((await db.all('SELECT 1 FROM space WHERE id = ?', id)).length) throw new HttpError(409, 'Diese Bereichs-ID gibt es schon.');
  await db.batch([
    ['INSERT INTO space (id, owner_id, created_at, name_enc) VALUES (?, ?, ?, ?)', id, userId, now, nameEnc],
    ["INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)", id, userId, now],
    ...(wrapped ? [['INSERT INTO space_key (space_id, user_id, version, wrapped_key, created_at) VALUES (?, ?, 1, ?, ?)', id, userId, wrapped, now] as [string, ...unknown[]]] : []),
  ]);
  return { id };
}

/** Rolle eines Mitglieds mit Zugriff (`active`); wer noch auf seinen Schlüssel wartet, hat keinen. */
export async function getRole(db: Db, spaceId: string, userId: string): Promise<Role | null> {
  const rows = await db.all<{ role: Role }>("SELECT role FROM space_member WHERE space_id = ? AND user_id = ? AND status = 'active'", spaceId, userId);
  return rows[0]?.role ?? null;
}

export async function getMember(db: Db, spaceId: string, userId: string): Promise<{ role: Role; status: MemberStatus } | null> {
  const rows = await db.all<{ role: Role; status: MemberStatus }>('SELECT role, status FROM space_member WHERE space_id = ? AND user_id = ?', spaceId, userId);
  return rows[0] ?? null;
}

/** Der Bereich wurde gelöscht (Grabstein in `space_gone`): 410, damit Geräte den Sync lokal ausschalten statt es endlos zu versuchen. */
export const GONE_MESSAGE = 'Dieser Bereich wurde gelöscht.';
export async function throwIfGone(db: Db, spaceId: string): Promise<void> {
  if ((await db.all('SELECT 1 FROM space_gone WHERE id = ?', spaceId)).length) throw new HttpError(410, GONE_MESSAGE, 'space_gone');
}

/** Wie `getRole`, wirft aber 403 für Fremde. */
export async function requireRole(db: Db, spaceId: string, userId: string, atLeast: 'member' | 'editor' | 'owner' = 'member'): Promise<Role> {
  const role = await getRole(db, spaceId, userId);
  if (!role) {
    await throwIfGone(db, spaceId);
    throw new HttpError(403, 'Kein Zugriff auf diesen Bereich.');
  }
  if (atLeast === 'owner' && role !== 'owner') throw new HttpError(403, 'Nur der Besitzer darf das.');
  if (atLeast === 'editor' && !canWrite(role)) throw new HttpError(403, 'Nur Lesezugriff.');
  return role;
}

/**
 * Neue Einladung. `encSecret`: das Einladungs-Geheimnis (steht nur im Link), verschlüsselt mit dem Bereichs-Schlüssel
 * `keyVersion` – Mitglieder können es lesen, der Server nicht.
 */
export async function createInvite(
  db: Db,
  spaceId: string,
  userId: string,
  role: InviteRole,
  secret: { encSecret: unknown; keyVersion: unknown },
  now = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  if (role !== 'editor' && role !== 'viewer') throw new HttpError(400, 'Ungültige Rolle.');
  const encSecret = checkB64(secret.encSecret, 'Einladungs-Geheimnis', 512);
  const keyVersion = Number(secret.keyVersion);
  if (!Number.isInteger(keyVersion) || keyVersion < 1) throw new HttpError(400, 'Ungültig: Schlüssel-Version.');
  await requireRole(db, spaceId, userId, 'owner');
  if (!(await canCreateSpace(db, userId, now))) throw new HttpError(403, SUBSCRIPTION_REQUIRED, 'subscription_required');
  const token = randomToken(32);
  const expiresAt = now + INVITE_TTL_MS;
  await db.all(
    'INSERT INTO space_invite (token_hash, space_id, role, created_by, expires_at, enc_secret, key_version) VALUES (?, ?, ?, ?, ?, ?, ?)',
    await hashToken(token),
    spaceId,
    role,
    userId,
    expiresAt,
    encSecret,
    keyVersion,
  );
  return { token, expiresAt };
}

/**
 * Löst eine Einladung ein (einmalig, befristet). Wer schon Mitglied ist, behält seine Rolle und verbraucht nichts.
 * Neue Mitglieder sind zunächst `pending_key`: Ein Besitzer-Gerät prüft `proof` (HMAC über den öffentlichen Schlüssel mit dem
 * Einladungs-Geheimnis aus dem Link) und hinterlegt dann den Bereichs-Schlüssel.
 */
export async function acceptInvite(db: Db, userId: string, token: string, proof: unknown, now = Date.now()): Promise<{ spaceId: string; role: Role; status: MemberStatus }> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 128) throw new HttpError(400, 'Ungültige Einladung.');
  const hash = await hashToken(token);
  const peek = await db.all<{ space_id: string; used_by: string | null; expires_at: number }>('SELECT space_id, used_by, expires_at FROM space_invite WHERE token_hash = ?', hash);
  const inv = peek[0];
  if (!inv) throw new HttpError(404, 'Diese Einladung gibt es nicht.');
  const existing = await getMember(db, inv.space_id, userId);
  if (existing) return { spaceId: inv.space_id, role: existing.role, status: existing.status };
  if (inv.used_by || inv.expires_at <= now) throw new HttpError(410, 'Die Einladung ist abgelaufen oder wurde schon benutzt.');
  const keys = (await db.all<{ public_key: string }>('SELECT public_key FROM account_keys WHERE user_id = ?', userId))[0];
  if (!keys) throw new HttpError(409, 'Richte zuerst die Verschlüsselung für dein Konto ein.');
  const proofB64 = checkB64(proof, 'Nachweis', 64, 20);
  // Atomar einlösen: nur ein Aufrufer gewinnt.
  const won = await db.all<{ space_id: string; role: InviteRole }>(
    'UPDATE space_invite SET used_by = ? WHERE token_hash = ? AND used_by IS NULL AND expires_at > ? RETURNING space_id, role',
    userId,
    hash,
    now,
  );
  if (!won[0]) throw new HttpError(410, 'Die Einladung ist abgelaufen oder wurde schon benutzt.');
  await db.all(
    "INSERT OR IGNORE INTO space_member (space_id, user_id, role, created_at, status, public_key, proof, invite_hash) VALUES (?, ?, ?, ?, 'pending_key', ?, ?, ?)",
    won[0].space_id,
    userId,
    won[0].role,
    now,
    keys.public_key,
    proofB64,
    hash,
  );
  const m = await getMember(db, won[0].space_id, userId);
  return { spaceId: won[0].space_id, role: m?.role ?? won[0].role, status: m?.status ?? 'pending_key' };
}

export interface MemberInfo {
  userId: string;
  name: string;
  email: string;
  role: Role;
  status: MemberStatus;
  /** Öffentlicher Schlüssel, wie er bei der Einladung hinterlegt wurde (Besitzer: leer, kennt seinen eigenen). */
  publicKey: string | null;
  proof: string | null;
  /** Verschlüsseltes Einladungs-Geheimnis der Einladung, über die das Mitglied kam. */
  invite: { encSecret: string; keyVersion: number } | null;
}

/** Mitglieder samt Nachweisen, damit ein Besitzer-Gerät sie prüfen kann. Nur für Mitglieder mit Zugriff. */
export async function listMembers(db: Db, spaceId: string, userId: string): Promise<{ members: MemberInfo[]; keyVersion: number; needsRotation: boolean }> {
  await requireRole(db, spaceId, userId);
  const rows = await db.all<{
    user_id: string;
    name: string;
    email: string;
    role: Role;
    status: MemberStatus;
    public_key: string | null;
    proof: string | null;
    enc_secret: string | null;
    key_version: number | null;
  }>(
    `SELECT m.user_id, u.name, u.email, m.role, m.status, m.public_key, m.proof, i.enc_secret, i.key_version
       FROM space_member m JOIN "user" u ON u.id = m.user_id LEFT JOIN space_invite i ON i.token_hash = m.invite_hash
      WHERE m.space_id = ? ORDER BY m.created_at, m.user_id`,
    spaceId,
  );
  const sp = (await db.all<{ key_version: number; needs_rotation: number }>('SELECT key_version, needs_rotation FROM space WHERE id = ?', spaceId))[0];
  return {
    keyVersion: sp?.key_version ?? 1,
    needsRotation: !!sp?.needs_rotation,
    members: rows.map((r) => ({
      userId: r.user_id,
      name: r.name,
      email: r.email,
      role: r.role,
      status: r.status,
      publicKey: r.public_key,
      proof: r.proof,
      invite: r.enc_secret ? { encSecret: r.enc_secret, keyVersion: Number(r.key_version) } : null,
    })),
  };
}

export interface WrappedKey {
  version: number;
  wrapped: string;
}

function parseKeys(keys: unknown): WrappedKey[] {
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 1000) throw new HttpError(400, 'Ungültig: Schlüssel.');
  return keys.map((k) => {
    const version = Number((k as WrappedKey)?.version);
    if (!Number.isInteger(version) || version < 1) throw new HttpError(400, 'Ungültig: Schlüssel-Version.');
    return { version, wrapped: checkB64((k as WrappedKey).wrapped, 'Schlüssel') };
  });
}

/**
 * Ein Besitzer-Gerät gibt ein wartendes Mitglied frei: alle bisherigen Versionen des Bereichs-Schlüssels, verpackt für dessen
 * öffentlichen Schlüssel. Danach ist das Mitglied `active`.
 */
export async function grantMemberKeys(db: Db, spaceId: string, ownerId: string, targetId: string, keys: unknown, now = Date.now()): Promise<void> {
  await requireRole(db, spaceId, ownerId, 'owner');
  const list = parseKeys(keys);
  const target = await getMember(db, spaceId, targetId);
  if (!target || target.status !== 'pending_key') throw new HttpError(409, 'Dieses Mitglied wartet nicht auf einen Schlüssel.');
  const cur = (await db.all<{ key_version: number }>('SELECT key_version FROM space WHERE id = ?', spaceId))[0]?.key_version ?? 1;
  const versions = new Set(list.map((k) => k.version));
  if (versions.size !== list.length || versions.size !== cur || [...versions].some((v) => v < 1 || v > cur)) throw new HttpError(409, 'Es fehlen Schlüssel-Versionen.');
  await db.batch([
    ...list.map((k) => ['INSERT OR REPLACE INTO space_key (space_id, user_id, version, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?)', spaceId, targetId, k.version, k.wrapped, now] as [string, ...unknown[]]),
    ["UPDATE space_member SET status = 'active' WHERE space_id = ? AND user_id = ? AND status = 'pending_key'", spaceId, targetId],
  ]);
}

/** Eigene verpackte Schlüssel eines aktiven Mitglieds (alle Versionen) und die aktuelle Version. */
export async function getMemberKeys(db: Db, spaceId: string, userId: string): Promise<{ current: number; keys: WrappedKey[] }> {
  await requireRole(db, spaceId, userId);
  const rows = await db.all<{ version: number; wrapped_key: string }>('SELECT version, wrapped_key FROM space_key WHERE space_id = ? AND user_id = ? ORDER BY version', spaceId, userId);
  const sp = (await db.all<{ key_version: number }>('SELECT key_version FROM space WHERE id = ?', spaceId))[0];
  return { current: sp?.key_version ?? 1, keys: rows.map((r) => ({ version: Number(r.version), wrapped: r.wrapped_key })) };
}

/**
 * Altbestand (Phase 1): Ein Gerät kennt das Bereichs-Geheimnis noch aus dem lokalen Speicher und verpackt es einmalig
 * für sich selbst. Nur für Versionen, die es für dieses Mitglied noch nicht gibt.
 */
export async function putOwnKey(db: Db, spaceId: string, userId: string, version: unknown, wrapped: unknown, now = Date.now()): Promise<void> {
  await requireRole(db, spaceId, userId);
  const v = Number(version);
  const cur = (await db.all<{ key_version: number }>('SELECT key_version FROM space WHERE id = ?', spaceId))[0]?.key_version ?? 1;
  if (!Number.isInteger(v) || v < 1 || v > cur) throw new HttpError(400, 'Ungültig: Schlüssel-Version.');
  const rows = await db.all(
    'INSERT OR IGNORE INTO space_key (space_id, user_id, version, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?) RETURNING version',
    spaceId,
    userId,
    v,
    checkB64(wrapped, 'Schlüssel'),
    now,
  );
  if (!rows.length) throw new HttpError(409, 'Für diese Version gibt es schon einen Schlüssel.');
}

/** Mitgliedschaft samt verpackter Schlüssel und Tickets entfernen; `true`, wenn das Mitglied schon Schlüssel hatte (dann muss rotiert werden). */
async function dropMember(db: Db, spaceId: string, targetId: string): Promise<boolean> {
  const target = await getMember(db, spaceId, targetId);
  if (!target) throw new HttpError(404, 'Dieses Mitglied gibt es nicht.');
  const hadKeys = target.status === 'active';
  await db.batch([
    ['DELETE FROM space_key WHERE space_id = ? AND user_id = ?', spaceId, targetId],
    ['DELETE FROM ws_ticket WHERE space_id = ? AND user_id = ?', spaceId, targetId],
    ['DELETE FROM space_member WHERE space_id = ? AND user_id = ?', spaceId, targetId],
    ...(hadKeys ? [['UPDATE space SET needs_rotation = 1 WHERE id = ?', spaceId] as [string, ...unknown[]]] : []),
  ]);
  return hadKeys;
}

/**
 * Der Besitzer entfernt ein Mitglied: Mitgliedschaft, verpackte Schlüssel und offene WebSocket-Tickets verschwinden sofort.
 * War das Mitglied schon freigegeben, muss danach ein Besitzer-Gerät den Bereichs-Schlüssel rotieren (`needs_rotation`).
 * Der Aufrufer schließt zusätzlich die offenen Verbindungen (Durable Object `kick`).
 */
export async function removeMember(db: Db, spaceId: string, ownerId: string, targetId: string): Promise<{ needsRotation: boolean }> {
  await requireRole(db, spaceId, ownerId, 'owner');
  if (targetId === ownerId) throw new HttpError(400, 'Der Besitzer kann sich nicht selbst entfernen.');
  return { needsRotation: await dropMember(db, spaceId, targetId) };
}

/** Ein Mitglied verlässt den Bereich selbst (nicht der Besitzer: der löscht den Bereich). Danach muss rotiert werden wie beim Entfernen. */
export async function leaveSpace(db: Db, spaceId: string, userId: string): Promise<{ needsRotation: boolean }> {
  const me = await getMember(db, spaceId, userId);
  if (!me) throw new HttpError(404, 'Du bist kein Mitglied dieses Bereichs.');
  if (me.role === 'owner') throw new HttpError(400, 'Als Besitzer kannst du den Bereich nicht verlassen. Lösche ihn stattdessen.');
  return { needsRotation: await dropMember(db, spaceId, userId) };
}

/** Der Besitzer ändert die Rolle eines anderen Mitglieds (Bearbeiten oder Nur lesen). Schlüssel bleiben gleich, die Rolle erzwingt der Server. */
export async function setMemberRole(db: Db, spaceId: string, ownerId: string, targetId: string, role: unknown): Promise<{ role: InviteRole }> {
  if (role !== 'editor' && role !== 'viewer') throw new HttpError(400, 'Ungültige Rolle.');
  await requireRole(db, spaceId, ownerId, 'owner');
  if (targetId === ownerId) throw new HttpError(400, 'Die Rolle des Besitzers lässt sich nicht ändern.');
  const rows = await db.all('UPDATE space_member SET role = ? WHERE space_id = ? AND user_id = ? AND role <> \'owner\' RETURNING user_id', role, spaceId, targetId);
  if (!rows.length) throw new HttpError(404, 'Dieses Mitglied gibt es nicht.');
  return { role };
}

/**
 * Der Besitzer löscht den Bereich: alle Zeilen in D1 (Mitglieder, Schlüssel, Einladungen, Tickets). Die Daten im Durable Object
 * löscht der Aufrufer vorher (Worker: `wipe()`), damit nichts verwaist zurückbleibt.
 */
export async function deleteSpaceRows(db: Db, spaceId: string, ownerId: string): Promise<void> {
  await requireRole(db, spaceId, ownerId, 'owner');
  await deleteSpaceRowsUnchecked(db, spaceId);
}

/** Wie `deleteSpaceRows`, aber ohne Rollenprüfung: für den täglichen Aufräum-Lauf (src/retention.ts), der im Namen des Betreibers löscht. */
export async function deleteSpaceRowsUnchecked(db: Db, spaceId: string, now = Date.now()): Promise<void> {
  await db.batch([
    // Grabstein zuerst: Geräte, die den Bereich noch kennen, bekommen danach 410 statt 403.
    ['INSERT OR REPLACE INTO space_gone (id, deleted_at) VALUES (?, ?)', spaceId, now],
    // Link-Freigaben des Bereichs (Altbestand) samt Personen; ihre IDs bleiben als Grabstein gesperrt.
    ['INSERT OR IGNORE INTO share_gone (id, deleted_at) SELECT id, ? FROM share WHERE space_id = ?', now, spaceId],
    ['DELETE FROM share_member WHERE share_id IN (SELECT id FROM share WHERE space_id = ?)', spaceId],
    ['DELETE FROM share WHERE space_id = ?', spaceId],
    ['DELETE FROM space_invite WHERE space_id = ?', spaceId],
    ['DELETE FROM space_key WHERE space_id = ?', spaceId],
    ['DELETE FROM space_member WHERE space_id = ?', spaceId],
    ['DELETE FROM ws_ticket WHERE space_id = ?', spaceId],
    ['DELETE FROM space WHERE id = ?', spaceId],
  ]);
}

/**
 * Ein Besitzer-Gerät hat die Version n+1 des Bereichs-Schlüssels erzeugt und für alle aktiven Mitglieder verpackt.
 * Der Server prüft nur Form und Vollständigkeit (jedes aktive Mitglied genau einmal) und stellt die aktuelle Version um.
 */
export async function rotateSpaceKey(db: Db, spaceId: string, ownerId: string, version: unknown, keys: unknown, now = Date.now()): Promise<{ version: number }> {
  await requireRole(db, spaceId, ownerId, 'owner');
  const v = Number(version);
  const cur = (await db.all<{ key_version: number }>('SELECT key_version FROM space WHERE id = ?', spaceId))[0]?.key_version ?? 1;
  if (!Number.isInteger(v) || v !== cur + 1) throw new HttpError(409, 'Die Schlüssel-Version stimmt nicht mehr. Bitte neu laden.');
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 1000) throw new HttpError(400, 'Ungültig: Schlüssel.');
  const list = keys.map((k) => ({ userId: checkB64((k as { userId?: unknown })?.userId, 'Mitglied', 64), wrapped: checkB64((k as { wrapped?: unknown })?.wrapped, 'Schlüssel') }));
  const active = (await db.all<{ user_id: string }>("SELECT user_id FROM space_member WHERE space_id = ? AND status = 'active'", spaceId)).map((r) => r.user_id);
  if (new Set(list.map((k) => k.userId)).size !== list.length || list.length !== active.length || !active.every((u) => list.some((k) => k.userId === u))) {
    throw new HttpError(409, 'Die Mitglieder haben sich geändert. Bitte neu laden.');
  }
  await db.batch([
    ...list.map((k) => ['INSERT INTO space_key (space_id, user_id, version, wrapped_key, created_at) VALUES (?, ?, ?, ?, ?)', spaceId, k.userId, v, k.wrapped, now] as [string, ...unknown[]]),
    ['UPDATE space SET key_version = ?, needs_rotation = 0 WHERE id = ? AND key_version = ?', v, spaceId, cur],
  ]);
  return { version: v };
}

export interface UserSpace {
  id: string;
  role: Role;
  status: MemberStatus;
  /** Name des Vaults, verschlüsselt mit dem Bereichs-Schlüssel (nur Besitzer-Konto sieht ihn sinnvoll; der Server nie im Klartext). */
  nameEnc: string | null;
  createdAt: number;
}

/** Alle Bereiche, in denen das Konto Mitglied ist (auch wartend), damit ein weiteres Gerät sie verbinden kann. */
export async function userSpaces(db: Db, userId: string): Promise<UserSpace[]> {
  const rows = await db.all<{ id: string; role: Role; status: MemberStatus; name_enc: string | null; created_at: number }>(
    'SELECT m.space_id AS id, m.role, m.status, s.name_enc, s.created_at FROM space_member m JOIN space s ON s.id = m.space_id WHERE m.user_id = ? ORDER BY m.created_at',
    userId,
  );
  return rows.map((r) => ({ id: r.id, role: r.role, status: r.status, nameEnc: r.name_enc ?? null, createdAt: Number(r.created_at) }));
}

/** Der Besitzer legt den (verschlüsselten) Namen des Vaults ab, z. B. nach dem Umbenennen. */
export async function setSpaceName(db: Db, spaceId: string, ownerId: string, nameEnc: unknown): Promise<void> {
  await requireRole(db, spaceId, ownerId, 'owner');
  await db.all('UPDATE space SET name_enc = ? WHERE id = ? RETURNING id', checkB64(nameEnc, 'Name', NAME_MAX), spaceId);
}

/** Einmal-Ticket für den WebSocket (60 s). */
export async function issueTicket(db: Db, spaceId: string, userId: string, now = Date.now()): Promise<{ ticket: string; expiresAt: number }> {
  await requireRole(db, spaceId, userId);
  await db.all('DELETE FROM ws_ticket WHERE expires_at <= ?', now);
  const ticket = randomToken(32);
  const expiresAt = now + TICKET_TTL_MS;
  await db.all('INSERT INTO ws_ticket (token_hash, space_id, user_id, expires_at) VALUES (?, ?, ?, ?)', await hashToken(ticket), spaceId, userId, expiresAt);
  return { ticket, expiresAt };
}

/** Verbraucht ein Ticket. `null`, wenn unbekannt, abgelaufen, für einen anderen Bereich oder der Nutzer kein Mitglied mehr ist. */
export async function consumeTicket(db: Db, spaceId: string, ticket: string, now = Date.now()): Promise<{ userId: string; role: Role } | null> {
  if (typeof ticket !== 'string' || ticket.length < 16 || ticket.length > 128) return null;
  const rows = await db.all<{ space_id: string; user_id: string; expires_at: number }>('DELETE FROM ws_ticket WHERE token_hash = ? RETURNING space_id, user_id, expires_at', await hashToken(ticket));
  const t = rows[0];
  if (!t || t.expires_at <= now || t.space_id !== spaceId) return null;
  const role = await getRole(db, spaceId, t.user_id);
  return role ? { userId: t.user_id, role } : null;
}

/** Teil des Pfads entschlüsseln; kaputte %-Kodierung ist ein Fehler des Aufrufers (400), kein Serverfehler. */
export function decodePathPart(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new HttpError(400, 'Ungültige Adresse.');
  }
}

export async function ownedSpaceIds(db: Db, userId: string): Promise<string[]> {
  return (await db.all<{ id: string }>('SELECT id FROM space WHERE owner_id = ?', userId)).map((r) => r.id);
}

/**
 * Löscht alles zu einem Konto: Mitgliedschaften, Einladungen, Tickets, eigene Bereiche samt Mitgliedern, Sitzungen, Konto,
 * Schlüssel, Passkeys, Freigaben, Abo und Mengenbegrenzungen mit der E-Mail-Adresse bzw. Konto-ID.
 * Die Daten der Durable Objects eigener Bereiche löscht der Aufrufer vorher (`ownedSpaceIds`).
 * Fremde Bereiche, in denen das Konto Schlüssel hatte, müssen danach rotiert werden (`needs_rotation`).
 */
export async function deleteAccountData(db: Db, userId: string, email: string): Promise<void> {
  if (!userId) throw new Error('Konto-ID fehlt');
  const owned = '(SELECT id FROM space WHERE owner_id = ?)';
  const mail = email.trim().toLowerCase();
  await db.batch([
    // Grabsteine für die eigenen Bereiche: Geräte anderer Mitglieder bekommen 410 statt 403 (wie beim Löschen eines Bereichs).
    [`INSERT OR REPLACE INTO space_gone (id, deleted_at) SELECT id, ? FROM space WHERE owner_id = ?`, Date.now(), userId],
    // Wie beim Entfernen eines Mitglieds: Wer Schlüssel kannte und geht, soll Neues nicht mehr lesen können.
    ["UPDATE space SET needs_rotation = 1 WHERE owner_id <> ? AND id IN (SELECT space_id FROM space_member WHERE user_id = ? AND status = 'active')", userId, userId],
    // Einladungen, die das Konto erstellt oder eingelöst hat (auch in fremden Bereichen).
    // Link-Freigaben, die das Konto erstellt hat oder die in seinen Bereichen liegen (die Durable Objects leert der Aufrufer vorher).
    // Grabstein zuerst: Mitglieder und Besucher bekommen danach 410 statt 404, und die IDs werden nie wieder vergeben.
    [`INSERT OR IGNORE INTO share_gone (id, deleted_at) SELECT id, ? FROM share WHERE owner_id = ? OR created_by = ? OR space_id IN ${owned}`, Date.now(), userId, userId, userId],
    // Fremde Freigaben, in denen das Konto den Schlüssel kannte: der Besitzer muss rotieren.
    ["UPDATE share SET needs_rotation = 1 WHERE owner_id <> ? AND revoked_at IS NULL AND id IN (SELECT share_id FROM share_member WHERE status = 'active' AND (user_id = ? OR email = ?))", userId, userId, mail],
    [`DELETE FROM share_member WHERE share_id IN (SELECT id FROM share WHERE owner_id = ? OR created_by = ? OR space_id IN ${owned})`, userId, userId, userId],
    ['DELETE FROM share_member WHERE user_id = ? OR email = ?', userId, mail],
    [`DELETE FROM share WHERE owner_id = ? OR created_by = ? OR space_id IN ${owned}`, userId, userId, userId],
    [`DELETE FROM space_invite WHERE created_by = ? OR used_by = ? OR space_id IN ${owned}`, userId, userId, userId],
    [`DELETE FROM space_key WHERE user_id = ? OR space_id IN ${owned}`, userId, userId],
    [`DELETE FROM space_member WHERE user_id = ? OR space_id IN ${owned}`, userId, userId],
    ['DELETE FROM account_keys WHERE user_id = ?', userId],
    ['DELETE FROM subscription WHERE user_id = ?', userId],
    ['DELETE FROM pairing WHERE approver_id = ?', userId],
    ['DELETE FROM app_login WHERE user_id = ?', userId],
    ['DELETE FROM device_grant WHERE user_id = ?', userId],
    ['DELETE FROM passkey_wrap WHERE user_id = ?', userId],
    // Passkeys zum Anmelden (Plugin-Tabelle; hat ON DELETE CASCADE, hier ausdrücklich wie bei Sitzungen und Konten).
    ['DELETE FROM passkey WHERE userId = ?', userId],
    [`DELETE FROM ws_ticket WHERE user_id = ? OR space_id IN ${owned}`, userId, userId],
    ['DELETE FROM space WHERE owner_id = ?', userId],
    ['DELETE FROM session WHERE userId = ?', userId],
    ['DELETE FROM account WHERE userId = ?', userId],
    // Anmeldecodes (Kennung enthält die E-Mail-Adresse) und E-Mail-Wechsel (Kennung enthält die Konto-ID und die neue Adresse).
    // Genau passende Kennungen (Better Auth: `<Art>-otp-<E-Mail>`, beim Wechsel `change-email-otp-<Konto-ID>:<neue Adresse>`), kein Teilstring.
    [
      "DELETE FROM verification WHERE (? <> '' AND identifier IN ('sign-in-otp-' || ?, 'email-verification-otp-' || ?, 'forget-password-otp-' || ?)) OR substr(identifier, 1, length(?)) = ?",
      mail, mail, mail, mail, `change-email-otp-${userId}:`, `change-email-otp-${userId}:`,
    ],
    // Mengenbegrenzungen mit der E-Mail-Adresse oder Konto-ID im Schlüssel.
    [
      "DELETE FROM rate_limit WHERE (? <> '' AND (key IN ('otp-mail:' || ?, 'otpv-mail:' || ?) OR substr(key, 1, length(?)) = ? OR substr(key, 1, length(?)) = ? OR substr(key, 1, length(?)) = ?)) OR key IN ('unlock:' || ?, 'unlock-offer:' || ?, 'share-relay:' || ?, 'share-lookup:' || ?, 'share-invite:' || ?, 'app-login-approve:' || ?)",
      mail, mail, mail, `otpv-pair:${mail}|`, `otpv-pair:${mail}|`, `otp-pair:${mail}|`, `otp-pair:${mail}|`, `otp-cool:${mail}|`, `otp-cool:${mail}|`, userId, userId, userId, userId, userId, userId,
    ],
    ['DELETE FROM user WHERE id = ?', userId],
  ]);
}
