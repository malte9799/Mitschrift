/**
 * Konto-Schlüssel (Phase 2). Der Server speichert nur Öffentliches und Verpacktes:
 * den öffentlichen X25519-Schlüssel, den privaten Schlüssel (mit dem Konto-Schlüssel verschlüsselt) und den
 * Konto-Schlüssel selbst, verpackt mit dem Wiederherstellungsschlüssel. Alle Werte sind base64url.
 */
import { HttpError, checkB64, type Db } from './spaces';

export interface AccountKeys {
  publicKey: string;
  encPrivateKey: string;
  wrappedAmkRecovery: string;
}

interface Row {
  public_key: string;
  enc_private_key: string;
  wrapped_amk_recovery: string;
}

export async function getAccountKeys(db: Db, userId: string): Promise<AccountKeys | null> {
  const r = (await db.all<Row>('SELECT public_key, enc_private_key, wrapped_amk_recovery FROM account_keys WHERE user_id = ?', userId))[0];
  return r ? { publicKey: r.public_key, encPrivateKey: r.enc_private_key, wrappedAmkRecovery: r.wrapped_amk_recovery } : null;
}

/** Einrichten: nur einmal (danach 409). Ein Neuanfang bräuchte eine eigene, ausdrückliche Bestätigung. */
export async function setupAccountKeys(db: Db, userId: string, body: Record<string, unknown>, now = Date.now()): Promise<void> {
  const publicKey = checkB64(body.publicKey, 'öffentlicher Schlüssel', 64, 43);
  const encPrivateKey = checkB64(body.encPrivateKey, 'privater Schlüssel', 512);
  const wrapped = checkB64(body.wrappedAmkRecovery, 'Wiederherstellung', 512);
  const rows = await db.all('INSERT OR IGNORE INTO account_keys (user_id, public_key, enc_private_key, wrapped_amk_recovery, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING user_id', userId, publicKey, encPrivateKey, wrapped, now, now);
  if (!rows.length) throw new HttpError(409, 'Die Verschlüsselung ist für dieses Konto schon eingerichtet.');
}

/** Neuer Wiederherstellungsschlüssel: der Konto-Schlüssel wird neu verpackt, der alte Schlüssel ist damit ungültig. */
export async function rewrapRecovery(db: Db, userId: string, wrapped: unknown, now = Date.now()): Promise<void> {
  const w = checkB64(wrapped, 'Wiederherstellung', 512);
  const rows = await db.all('UPDATE account_keys SET wrapped_amk_recovery = ?, updated_at = ? WHERE user_id = ? RETURNING user_id', w, now, userId);
  if (!rows.length) throw new HttpError(404, 'Noch keine Verschlüsselung eingerichtet.');
}

/** Öffentlicher Schlüssel eines anderen Kontos – nur, wenn beide (mit Zugriff) im selben Bereich sind. */
export async function sharedPublicKey(db: Db, requesterId: string, targetId: string): Promise<string> {
  const rows = await db.all<{ public_key: string }>(
    `SELECT k.public_key FROM account_keys k
      WHERE k.user_id = ? AND EXISTS (
        SELECT 1 FROM space_member a JOIN space_member b ON a.space_id = b.space_id
         WHERE a.user_id = ? AND b.user_id = ? AND a.status = 'active')`,
    targetId,
    requesterId,
    targetId,
  );
  if (!rows[0]) throw new HttpError(404, 'Kein öffentlicher Schlüssel gefunden.');
  return rows[0].public_key;
}
