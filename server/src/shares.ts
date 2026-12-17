/**
 * Link-Freigaben (Phase 5): Zeilen in D1, Zugriffsprüfung für anonyme Besucher, kurzlebige signierte Tickets und die
 * Nachrichten-Regeln eines Freigabe-Raums. Reine Funktionen (testbar gegen node:sqlite); das Durable Object steht in shareRoom.ts.
 * Der Server sieht nie den Schlüssel einer Freigabe, nur verschlüsselte Bytes und – zum Prüfen eines Bearbeiten-Links – kurz das
 * Schreib-Geheimnis (gespeichert wird nur sein Hash).
 */
import { spaceEntitled } from './billing/entitlement';
import type { ShareRole } from './shareProtocol';
import { HttpError, SUBSCRIPTION_REQUIRED, getRole, hashToken, requireRole, type Db } from './spaces';

export { SHARE_MAX_BYTES, handleShareMessage, type ShareRole } from './shareProtocol';

export const SHARE_ID = /^[A-Za-z0-9_-]{22}$/;
/** Wie viele aktive Link-Freigaben ein Bereich höchstens hat. */
export const MAX_SHARES_PER_SPACE = 100;
export const SHARE_TICKET_TTL_MS = 60 * 1000;
/** Widerrufene Freigaben bleiben so lange als Zeile stehen (Hinweis „widerrufen“ für Besucher). */
export const REVOKED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const SHARE_PAUSED_NOTE = 'Diese Freigabe ist pausiert, weil das Abo des Besitzers abgelaufen ist.';


export interface ShareRow {
  id: string;
  space_id: string;
  created_by: string;
  write_hash: string | null;
  created_at: number;
  revoked_at: number | null;
}

const HEX64 = /^[0-9a-f]{64}$/;

export async function getShare(db: Db, id: string): Promise<ShareRow | null> {
  return (await db.all<ShareRow>('SELECT * FROM share WHERE id = ?', id))[0] ?? null;
}

/**
 * Legt eine Freigabe für einen Bereich an. Das Gerät wählt die ID (steckt im Link) und schickt bei einem Bearbeiten-Link den Hash
 * des Schreib-Geheimnisses. Nötig: Schreibrecht im Bereich und ein gültiges Abo des Bereichs-Besitzers (wie beim Einladen).
 */
export async function createShare(db: Db, spaceId: string, userId: string, opts: { id?: unknown; writeHash?: unknown }, now = Date.now()): Promise<{ id: string }> {
  await requireRole(db, spaceId, userId, 'editor');
  if (!(await spaceEntitled(db, spaceId, now))) throw new HttpError(403, SUBSCRIPTION_REQUIRED, 'subscription_required');
  if (typeof opts.id !== 'string' || !SHARE_ID.test(opts.id)) throw new HttpError(400, 'Ungültig: Freigabe-ID.');
  if (opts.writeHash !== undefined && opts.writeHash !== null && (typeof opts.writeHash !== 'string' || !HEX64.test(opts.writeHash))) throw new HttpError(400, 'Ungültig: Schreib-Nachweis.');
  const active = Number((await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM share WHERE space_id = ? AND revoked_at IS NULL', spaceId))[0]?.n ?? 0);
  if (active >= MAX_SHARES_PER_SPACE) throw new HttpError(409, 'Dieser Bereich hat schon sehr viele Link-Freigaben. Widerrufe einige, bevor du neue erstellst.');
  if (await getShare(db, opts.id)) throw new HttpError(409, 'Diese Freigabe-ID gibt es schon.');
  await db.all('INSERT INTO share (id, space_id, created_by, write_hash, created_at) VALUES (?, ?, ?, ?, ?)', opts.id, spaceId, userId, opts.writeHash ?? null, now);
  return { id: opts.id };
}

/** Widerruft eine Freigabe (Schreibrecht im Bereich nötig). Der Aufrufer leert danach das Durable Object. Mehrfach aufrufbar. */
export async function revokeShare(db: Db, shareId: string, userId: string, now = Date.now()): Promise<{ spaceId: string }> {
  const s = await getShare(db, shareId);
  if (!s) throw new HttpError(404, 'Diese Freigabe gibt es nicht.');
  await requireRole(db, s.space_id, userId, 'editor');
  if (!s.revoked_at) await db.all('UPDATE share SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', now, shareId);
  return { spaceId: s.space_id };
}

/** Alle Freigaben eines Bereichs (auch widerrufene), z. B. um ihre Durable Objects zu leeren. */
export async function shareIdsOfSpace(db: Db, spaceId: string): Promise<string[]> {
  return (await db.all<{ id: string }>('SELECT id FROM share WHERE space_id = ?', spaceId)).map((r) => r.id);
}

/** Freigaben, die mit einem Konto verschwinden: die selbst erstellten und die in den eigenen Bereichen. */
export async function shareIdsOfAccount(db: Db, userId: string): Promise<string[]> {
  return (await db.all<{ id: string }>('SELECT id FROM share WHERE created_by = ? OR space_id IN (SELECT id FROM space WHERE owner_id = ?)', userId, userId)).map((r) => r.id);
}

/** Zeile einer nutzbaren Freigabe; 404 unbekannt, 410 widerrufen. */
export async function requireLiveShare(db: Db, id: string): Promise<ShareRow> {
  const s = await getShare(db, id);
  if (!s) throw new HttpError(404, 'Diesen Link gibt es nicht.', 'not_found');
  if (s.revoked_at) throw new HttpError(410, 'Dieser Link wurde widerrufen.', 'revoked');
  return s;
}

/**
 * Rolle für ein Ticket. Mit `relayUserId` (angemeldetes Mitglied mit Schreibrecht, vermittelt zwischen Bereich und Freigabe): `editor`.
 * Sonst entscheidet das Schreib-Geheimnis: keins → `viewer`; das richtige → `editor`; ein falsches → 403 (kein stilles Zurückstufen).
 */
export async function shareRoleFor(db: Db, share: ShareRow, opts: { writeSecret?: unknown; relayUserId?: string }): Promise<ShareRole> {
  if (opts.relayUserId) {
    const role = await getRole(db, share.space_id, opts.relayUserId);
    if (role !== 'owner' && role !== 'editor') throw new HttpError(403, 'Kein Schreibrecht im Bereich dieser Freigabe.');
    return 'editor';
  }
  if (opts.writeSecret === undefined || opts.writeSecret === null || opts.writeSecret === '') return 'viewer';
  if (typeof opts.writeSecret !== 'string' || opts.writeSecret.length > 128 || !share.write_hash) throw new HttpError(403, 'Der Bearbeiten-Link ist nicht gültig.');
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

export async function signShareTicket(secret: string, shareId: string, role: ShareRole, now = Date.now()): Promise<{ ticket: string; expiresAt: number }> {
  const expiresAt = now + SHARE_TICKET_TTL_MS;
  const body = b64u(new TextEncoder().encode(JSON.stringify({ s: shareId, r: role, e: expiresAt })));
  const sig = b64u(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), new TextEncoder().encode(body))));
  return { ticket: `${body}.${sig}`, expiresAt };
}

/** Rolle aus einem gültigen Ticket für genau diese Freigabe, sonst `null`. */
export async function verifyShareTicket(secret: string, shareId: string, ticket: string, now = Date.now()): Promise<ShareRole | null> {
  const [body, sig, extra] = String(ticket).split('.');
  if (!body || !sig || extra !== undefined || ticket.length > 400) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), fromB64u(sig), new TextEncoder().encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64u(body))) as { s?: string; r?: string; e?: number };
    if (p.s !== shareId || typeof p.e !== 'number' || p.e <= now || (p.r !== 'viewer' && p.r !== 'editor')) return null;
    return p.r;
  } catch {
    return null;
  }
}
