/**
 * Passkeys (WebAuthn + PRF) zum Entsperren: Der Server hält je Passkey den Konto-Schlüssel nur verpackt mit einem Schlüssel,
 * der aus der PRF-Ausgabe des Passkeys stammt (die verlässt das Gerät bzw. den Schlüsselbund nie). Nur die eigenen Zeilen sind erreichbar.
 */
import { HttpError, checkB64, type Db } from './spaces';

export const MAX_PASSKEYS = 10;

export interface PasskeyWrap {
  credentialId: string;
  salt: string;
  wrappedAmk: string;
  label: string;
  createdAt: number;
}

interface Row {
  credential_id: string;
  salt: string;
  wrapped_amk: string;
  label: string;
  created_at: number;
}

const out = (r: Row): PasskeyWrap => ({ credentialId: r.credential_id, salt: r.salt, wrappedAmk: r.wrapped_amk, label: r.label, createdAt: r.created_at });

export async function listPasskeys(db: Db, userId: string): Promise<PasskeyWrap[]> {
  return (await db.all<Row>('SELECT * FROM passkey_wrap WHERE user_id = ? ORDER BY created_at', userId)).map(out);
}

export async function addPasskey(db: Db, userId: string, body: Record<string, unknown>, now = Date.now()): Promise<void> {
  const credentialId = checkB64(body.credentialId, 'Passkey', 1024);
  const salt = checkB64(body.salt, 'Salt', 128, 16);
  const wrapped = checkB64(body.wrappedAmk, 'Schlüssel', 512);
  const label = (typeof body.label === 'string' ? body.label.trim() : '').slice(0, 60) || 'Passkey';
  const n = (await db.all<{ n: number }>('SELECT count(*) AS n FROM passkey_wrap WHERE user_id = ?', userId))[0]?.n ?? 0;
  if (n >= MAX_PASSKEYS) throw new HttpError(409, `Mehr als ${MAX_PASSKEYS} Passkeys sind nicht möglich. Entferne zuerst einen.`);
  const rows = await db.all('INSERT OR IGNORE INTO passkey_wrap (user_id, credential_id, salt, wrapped_amk, label, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING user_id', userId, credentialId, salt, wrapped, label, now);
  if (!rows.length) throw new HttpError(409, 'Dieser Passkey ist schon hinterlegt.');
}

export async function deletePasskey(db: Db, userId: string, credentialId: string): Promise<void> {
  const rows = await db.all('DELETE FROM passkey_wrap WHERE user_id = ? AND credential_id = ? RETURNING user_id', userId, credentialId);
  if (!rows.length) throw new HttpError(404, 'Diesen Passkey gibt es nicht.');
}
