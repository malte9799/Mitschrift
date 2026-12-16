import { DatabaseSync } from 'node:sqlite';
import type { Sql } from '../src/store';

/** SQLite im Speicher mit derselben Schnittstelle wie `ctx.storage.sql` – für Tests ohne Workers-Laufzeit. */
export function memorySql(): Sql {
  const db = new DatabaseSync(':memory:');
  return {
    exec(query, ...params) {
      const p = params.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)) as never[];
      return db.prepare(query).all(...p) as Record<string, unknown>[];
    },
    transaction(fn) {
      db.exec('BEGIN');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
