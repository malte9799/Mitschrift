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
    // Zähler für den belegten Platz (Bytes der verschlüsselten Zeilen), damit die Anzeige nicht das ganze Log durchsucht.
    sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  }

  /** Bytes einer Zeile, wie sie gezählt werden: Dokument-ID plus verschlüsselte Daten. */
  private static size = 'LENGTH(docId) + LENGTH(data)';

  /**
   * Belegter Platz und Zahl der Zeilen. Der Zähler wird bei Bedarf einmalig aus dem Log berechnet (Bereiche von vor dem Zähler)
   * und danach bei jedem Schreiben mitgeführt.
   */
  usage(): { bytes: number; rows: number } {
    const stored = this.sql.exec("SELECT v FROM meta WHERE k = 'bytes'");
    let bytes: number;
    if (stored.length) bytes = Number(stored[0].v);
    else {
      bytes = Number(this.sql.exec(`SELECT COALESCE(SUM(${SpaceStore.size}), 0) AS n FROM updates`)[0].n);
      this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('bytes', ?)", bytes);
    }
    return { bytes, rows: Number(this.sql.exec('SELECT COUNT(*) AS n FROM updates')[0].n) };
  }

  /** Zähler anpassen, aber nur, wenn es ihn schon gibt (sonst rechnet `usage()` ihn beim ersten Mal korrekt aus dem Log). */
  private bump(delta: number) {
    this.sql.exec("UPDATE meta SET v = MAX(0, v + ?) WHERE k = 'bytes'", delta);
  }

  /** Hängt ein verschlüsseltes Update an und gibt die laufende Nummer zurück. */
  append(docId: string, data: Uint8Array): number {
    if (data.byteLength > MAX_UPDATE_BYTES) throw new Error('Update zu groß');
    const rows = this.sql.exec('INSERT INTO updates (docId, data) VALUES (?, ?) RETURNING seq', docId, toBuffer(data));
    this.bump(docId.length + data.byteLength);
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
      const gone = Number(this.sql.exec(`SELECT COALESCE(SUM(${SpaceStore.size}), 0) AS n FROM updates WHERE docId = ? AND seq <= ?`, docId, upToSeq)[0].n);
      this.sql.exec('DELETE FROM updates WHERE docId = ? AND seq <= ?', docId, upToSeq);
      this.bump(-gone);
      return this.append(docId, data);
    });
  }
}
