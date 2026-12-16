/** Speicher-Logik eines Bereichs (Durable Object). Bewusst unabhängig von Cloudflare, damit sie sich testen lässt. */

export const MAX_UPDATE_BYTES = 700_000;
export const MAX_AWARE_BYTES = 64_000;
export const MAX_PAGE = 500;
export const DEFAULT_PAGE = 200;

export interface Sql {
  exec(query: string, ...params: unknown[]): Record<string, unknown>[];
  transaction<T>(fn: () => T): T;
}

export interface UpdateRow {
  seq: number;
  docId: string;
  data: Uint8Array;
}

function toBytes(v: unknown): Uint8Array {
  return v instanceof ArrayBuffer ? new Uint8Array(v) : (v as Uint8Array);
}

/** Auf den exakten Puffer zuschneiden (Cloudflare bindet ArrayBuffer). */
function toBuffer(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

export class SpaceStore {
  constructor(private sql: Sql) {
    sql.exec('CREATE TABLE IF NOT EXISTS updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, docId TEXT NOT NULL, data BLOB NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS updates_doc ON updates (docId, seq)');
  }

  /** Hängt ein verschlüsseltes Update an und gibt die laufende Nummer zurück. */
  append(docId: string, data: Uint8Array): number {
    if (data.byteLength > MAX_UPDATE_BYTES) throw new Error('Update zu groß');
    const rows = this.sql.exec('INSERT INTO updates (docId, data) VALUES (?, ?) RETURNING seq', docId, toBuffer(data));
    return Number(rows[0].seq);
  }

  /** Seite des Logs ab `since` (exklusiv). */
  list(since: number, limit: number): { updates: UpdateRow[]; more: boolean } {
    const n = Math.max(1, Math.min(MAX_PAGE, Math.floor(limit) || DEFAULT_PAGE));
    const rows = this.sql.exec('SELECT seq, docId, data FROM updates WHERE seq > ? ORDER BY seq LIMIT ?', Math.max(0, Math.floor(since) || 0), n + 1);
    const more = rows.length > n;
    return { updates: rows.slice(0, n).map((r) => ({ seq: Number(r.seq), docId: String(r.docId), data: toBytes(r.data) })), more };
  }

  /** Ersetzt alle Zeilen von `docId` bis einschließlich `upToSeq` durch einen Schnappschuss. */
  compact(docId: string, upToSeq: number, data: Uint8Array): number {
    if (data.byteLength > MAX_UPDATE_BYTES) throw new Error('Schnappschuss zu groß');
    return this.sql.transaction(() => {
      this.sql.exec('DELETE FROM updates WHERE docId = ? AND seq <= ?', docId, upToSeq);
      return this.append(docId, data);
    });
  }
}
