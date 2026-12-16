import { openDB, deleteDB, type DBSchema, type IDBPDatabase } from 'idb';

interface SyncSchema extends DBSchema {
  /** Zustand je Dokument (Yjs-Update des ganzen Stands). Schlüssel: „index“ bzw. „n:<Notiz-ID>“. */
  docs: { key: string; value: Uint8Array };
  /** Noch nicht bestätigte Updates, in Reihenfolge. */
  outbox: { key: number; value: { docKey: string; update: Uint8Array } };
  meta: { key: string; value: unknown };
}

export interface OutboxRow {
  key: number;
  docKey: string;
  update: Uint8Array;
}

/** Lokaler Speicher des Sync (eigene IndexedDB je Bereich, getrennt von den Notizen). */
export class SyncDb {
  private constructor(
    private db: IDBPDatabase<SyncSchema>,
    readonly name: string,
  ) {}

  static async open(name: string) {
    const db = await openDB<SyncSchema>(name, 1, {
      upgrade(d) {
        d.createObjectStore('docs');
        d.createObjectStore('outbox', { autoIncrement: true });
        d.createObjectStore('meta');
      },
    });
    return new SyncDb(db, name);
  }

  static destroy(name: string) {
    return deleteDB(name);
  }

  close() {
    this.db.close();
  }

  getDoc(key: string) {
    return this.db.get('docs', key);
  }
  putDoc(key: string, state: Uint8Array) {
    return this.db.put('docs', state, key);
  }
  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.db.get('meta', key)) as T | undefined;
  }
  putMeta(key: string, value: unknown) {
    return this.db.put('meta', value, key);
  }

  /** Mehrere Dokumentzustände und ihre Ausgangs-Updates in einer Transaktion (Seeding). */
  async putMany(items: { docKey: string; state: Uint8Array }[]) {
    const tx = this.db.transaction(['docs', 'outbox'], 'readwrite');
    for (const it of items) {
      void tx.objectStore('docs').put(it.state, it.docKey);
      void tx.objectStore('outbox').add({ docKey: it.docKey, update: it.state });
    }
    await tx.done;
  }

  addOutbox(docKey: string, update: Uint8Array) {
    return this.db.add('outbox', { docKey, update });
  }
  deleteOutbox(key: number) {
    return this.db.delete('outbox', key);
  }
  async outboxBatch(limit: number): Promise<OutboxRow[]> {
    const out: OutboxRow[] = [];
    let cur = await this.db.transaction('outbox').store.openCursor();
    while (cur && out.length < limit) {
      out.push({ key: cur.key as number, ...cur.value });
      cur = await cur.continue();
    }
    return out;
  }
  outboxCount() {
    return this.db.count('outbox');
  }
}
