/**
 * Bereiche, Mitgliedschaft, Einladungen, WebSocket-Tickets und Kontolöschung (D1).
 * Reine Funktionen über `Db`, damit sie sich gegen node:sqlite testen lassen.
 */

export type Role = 'owner' | 'editor' | 'viewer';
export type InviteRole = 'editor' | 'viewer';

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
  ) {
    super(message);
  }
}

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

/**
 * Darf der Nutzer einen eigenen Bereich anlegen?
 * TODO Abo: später nur mit Abo (Sync der eigenen Notizen und Teilen). Mitarbeiten in eingeladenen Bereichen bleibt frei.
 */
export function canCreateSpace(_userId: string): boolean {
  return true;
}

export async function createSpace(db: Db, userId: string, now = Date.now()): Promise<{ id: string }> {
  if (!canCreateSpace(userId)) throw new HttpError(402, 'Dafür ist ein Abo nötig.');
  const id = randomToken(16);
  await db.batch([
    ['INSERT INTO space (id, owner_id, created_at) VALUES (?, ?, ?)', id, userId, now],
    ["INSERT INTO space_member (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)", id, userId, now],
  ]);
  return { id };
}

export async function getRole(db: Db, spaceId: string, userId: string): Promise<Role | null> {
  const rows = await db.all<{ role: Role }>('SELECT role FROM space_member WHERE space_id = ? AND user_id = ?', spaceId, userId);
  return rows[0]?.role ?? null;
}

/** Wie `getRole`, wirft aber 403 für Fremde. */
export async function requireRole(db: Db, spaceId: string, userId: string, atLeast: 'member' | 'editor' | 'owner' = 'member'): Promise<Role> {
  const role = await getRole(db, spaceId, userId);
  if (!role) throw new HttpError(403, 'Kein Zugriff auf diesen Bereich.');
  if (atLeast === 'owner' && role !== 'owner') throw new HttpError(403, 'Nur der Besitzer darf das.');
  if (atLeast === 'editor' && !canWrite(role)) throw new HttpError(403, 'Nur Lesezugriff.');
  return role;
}

export async function createInvite(db: Db, spaceId: string, userId: string, role: InviteRole, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  if (role !== 'editor' && role !== 'viewer') throw new HttpError(400, 'Ungültige Rolle.');
  await requireRole(db, spaceId, userId, 'owner');
  const token = randomToken(32);
  const expiresAt = now + INVITE_TTL_MS;
  await db.all('INSERT INTO space_invite (token_hash, space_id, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?)', await hashToken(token), spaceId, role, userId, expiresAt);
  return { token, expiresAt };
}

/** Löst eine Einladung ein (einmalig, befristet). Wer schon Mitglied ist, behält seine Rolle und verbraucht nichts. */
export async function acceptInvite(db: Db, userId: string, token: string, now = Date.now()): Promise<{ spaceId: string; role: Role }> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 128) throw new HttpError(400, 'Ungültige Einladung.');
  const hash = await hashToken(token);
  const peek = await db.all<{ space_id: string; used_by: string | null; expires_at: number }>('SELECT space_id, used_by, expires_at FROM space_invite WHERE token_hash = ?', hash);
  const inv = peek[0];
  if (!inv) throw new HttpError(404, 'Diese Einladung gibt es nicht.');
  const existing = await getRole(db, inv.space_id, userId);
  if (existing) return { spaceId: inv.space_id, role: existing };
  if (inv.used_by || inv.expires_at <= now) throw new HttpError(410, 'Die Einladung ist abgelaufen oder wurde schon benutzt.');
  // Atomar einlösen: nur ein Aufrufer gewinnt.
  const won = await db.all<{ space_id: string; role: InviteRole }>(
    'UPDATE space_invite SET used_by = ? WHERE token_hash = ? AND used_by IS NULL AND expires_at > ? RETURNING space_id, role',
    userId,
    hash,
    now,
  );
  if (!won[0]) throw new HttpError(410, 'Die Einladung ist abgelaufen oder wurde schon benutzt.');
  await db.all('INSERT OR IGNORE INTO space_member (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?)', won[0].space_id, userId, won[0].role, now);
  return { spaceId: won[0].space_id, role: (await getRole(db, won[0].space_id, userId)) ?? won[0].role };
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

export async function ownedSpaceIds(db: Db, userId: string): Promise<string[]> {
  return (await db.all<{ id: string }>('SELECT id FROM space WHERE owner_id = ?', userId)).map((r) => r.id);
}

/**
 * Löscht alles zu einem Konto: Mitgliedschaften, Einladungen, Tickets, eigene Bereiche samt Mitgliedern, Sitzungen, Konto.
 * Die Daten der Durable Objects eigener Bereiche löscht der Aufrufer vorher (`ownedSpaceIds`).
 */
export async function deleteAccountData(db: Db, userId: string, email: string): Promise<void> {
  const owned = '(SELECT id FROM space WHERE owner_id = ?)';
  await db.batch([
    [`DELETE FROM space_invite WHERE created_by = ? OR space_id IN ${owned}`, userId, userId],
    [`DELETE FROM space_member WHERE user_id = ? OR space_id IN ${owned}`, userId, userId],
    [`DELETE FROM ws_ticket WHERE user_id = ? OR space_id IN ${owned}`, userId, userId],
    ['DELETE FROM space WHERE owner_id = ?', userId],
    ['DELETE FROM session WHERE userId = ?', userId],
    ['DELETE FROM account WHERE userId = ?', userId],
    ['DELETE FROM verification WHERE ? <> \'\' AND instr(identifier, ?) > 0', email.toLowerCase(), email.toLowerCase()],
    ['DELETE FROM user WHERE id = ?', userId],
  ]);
}
