import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { HttpError, type Db } from '../src/spaces';

/** Echte Migrationen gegen SQLite im Speicher (D1 ist SQLite). */
export function testDb(): { db: Db; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, '../migrations');
  for (const f of readdirSync(dir).sort()) raw.exec(readFileSync(join(dir, f), 'utf8'));
  const db: Db = {
    async all(sql, ...p) {
      return raw.prepare(sql).all(...(p as never[])) as never;
    },
    async batch(stmts) {
      raw.exec('BEGIN');
      try {
        for (const [sql, ...p] of stmts) raw.prepare(sql).run(...(p as never[]));
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { db, raw };
}

export const addUser = (raw: DatabaseSync, id: string) => {
  raw.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)').run(id, id, `${id}@example.com`);
  raw.prepare('INSERT INTO account_keys (user_id, public_key, enc_private_key, wrapped_amk_recovery, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)').run(id, 'P'.repeat(43), 'priv', 'amk');
};

/** Status der Fehlermeldung: 0 = kein Fehler. */
export const status = async (p: Promise<unknown>) => p.then(() => 0, (e: unknown) => (e instanceof HttpError ? e.status : -1));
