import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type { Schema } from '@tiptap/pm/model';
import type { Note, PropValue } from '@/storage/types';
import { MissingKeyError, decrypt, docIdFor, encrypt, fromBase64, pack, toBase64, unpack, type KeyRing } from './crypto';
import type { SyncDb } from './db';
import { isDenied, type Connection, type Transport, type WireUpdate } from './transport';

/** Metadaten einer Notiz im Index-Dokument (je Feld eigener Wert, spätere Änderung gewinnt). */
export interface NoteMeta {
  title: string;
  parentId: string | null;
  folder: string | null;
  tags: string[];
  starred: boolean;
  template: boolean;
  props: Record<string, PropValue>;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
}

/** `denied`: Server lehnt ab (401 nicht angemeldet, 403 kein Zugriff) – kein automatisches Wiederholen. */
export type ConnState = 'off' | 'connecting' | 'online' | 'offline' | 'denied';

export interface SyncStatus {
  conn: ConnState;
  /** Updates in der Ausgangs-Warteschlange. */
  pending: number;
  seeding: { done: number; total: number } | null;
  /** HTTP-Status der Ablehnung, solange `conn === 'denied'` (410: der Bereich wurde gelöscht). */
  denied?: 401 | 403 | 410;
  /** Der Server nimmt keine Änderungen an (Abo des Besitzers abgelaufen). Lesen geht, Änderungen bleiben lokal in der Warteschlange. */
  paused?: boolean;
}

/** Wie der Sync Änderungen von anderen Geräten in den lokalen Speicher bringt (siehe bridge.ts). */
export interface Applier {
  /**
   * Metadaten dieser Notizen haben sich durch einen anderen Client geändert (oder die Notiz ist neu/gelöscht).
   * `initial`: erster Abgleich eines frischen lokalen Sync-Zustands (alles vom Server, nichts bekannt) – was lokal neuer ist,
   * bleibt dann unberührt und geht beim Abgleich mit dem Speicher (`reconcile`) hoch, statt vom Server überschrieben zu werden.
   */
  metaChanged(ids: string[], opts?: { initial?: boolean }): Promise<void> | void;
  /** Inhalt einer (nicht im Editor geöffneten) Notiz hat sich geändert. */
  contentChanged(id: string, doc: Y.Doc, opts?: { initial?: boolean }): Promise<void> | void;
}

export interface EngineOptions {
  /** Alle Schlüssel-Versionen des Bereichs; neue Nachrichten nutzen die aktuelle. */
  keys: KeyRing;
  db: SyncDb;
  transport: Transport;
  applier: Applier;
  /** ProseMirror-Schema, um Inhalte (Tiptap-JSON) beim Seeding in ein Y.Doc zu übernehmen. */
  schema: () => Schema | Promise<Schema>;
  /** Alle lokalen Notizen – für das einmalige Hochladen nach dem ersten Abgleich. */
  listNotes?: () => Promise<Note[]>;
  /** Wartezeiten für das Wiederverbinden (ms), zum Testen kürzer. */
  backoff?: number[];
  /**
   * Gleicht die lokalen Notizen mit dem Bereich ab (nach dem ersten Abgleich und nach jedem Wiederverbinden):
   * Notizen, die von außen entstanden oder geändert wurden (Ordner-Vault: anderer Editor, Sync-Dienst), gehen in den Sync.
   */
  reconcile?: () => Promise<void>;
  /** Hinweis des Servers an alle Geräte des Bereichs (`members`: Mitglieder geändert, `keys`: neue Schlüssel-Version). */
  onNotice?: (kind: string) => void;
}

export interface OpenNote {
  doc: Y.Doc;
  awareness: Awareness;
  release(): void;
}

const REMOTE = Symbol('remote');
const INDEX = 'index';
export const FIELD = 'default';
const PAGE = 500;
const SEED_BATCH = 100;
/** Pausierter Bereich: so lange warten, bevor neu verbunden wird, um zu sehen, ob das Abo wieder gilt. */
const PAUSE_RETRY_MS = 60_000;
const BACKOFF = [1000, 2000, 5000, 10000, 30000];

const noteKey = (id: string) => `n:${id}`;
const idOf = (docKey: string) => docKey.slice(2);

/** Notiz-Inhalt (Tiptap-JSON-String, oder Klartext einer von Hand bearbeiteten Datei) als ProseMirror-JSON. */
export function contentToDocJson(content: string): { type: 'doc'; content?: unknown[] } | null {
  if (!content) return null;
  try {
    const doc = JSON.parse(content);
    if (doc && typeof doc === 'object' && doc.type === 'doc') return dropEmptyText(doc);
  } catch {
    /* unten als Text */
  }
  return { type: 'doc', content: content.split(/\n/).map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' })) };
}

/** Leere Textknoten (`{type:'text', text:''}`) entfernen – ältere Notizen enthalten sie, ProseMirror lehnt sie ab. */
function dropEmptyText<T>(node: T): T {
  if (!node || typeof node !== 'object') return node;
  const n = node as { content?: unknown[] };
  if (!Array.isArray(n.content)) return node;
  const content = n.content
    .filter((c) => !(c && typeof c === 'object' && (c as { type?: string }).type === 'text' && !(c as { text?: string }).text))
    .map(dropEmptyText);
  return { ...node, content };
}

/** JSON in ein Y-Fragment schreiben; eine kaputte Notiz darf das Hochladen der übrigen nie aufhalten. */
function fillFragment(schema: Schema, json: object, frag: Y.XmlFragment, id: string) {
  try {
    prosemirrorJSONToYXmlFragment(schema, json, frag);
  } catch (err) {
    console.warn(`[Sync] Inhalt der Notiz ${id} ließ sich nicht übernehmen`, err);
  }
}

/** JSON mit sortierten Schlüsseln, damit gleicher Inhalt immer denselben Text ergibt. */
function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Yjs-clientID aus (Notiz, Inhalt): erste 4 Byte von SHA-256 als vorzeichenlose 32-Bit-Zahl (nie 0). */
export async function seedClientId(noteId: string, json: object): Promise<number> {
  const bytes = new TextEncoder().encode(`${noteId}\0${canonicalJson(json)}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return (new DataView(hash.buffer).getUint32(0) || 1) >>> 0;
}

/**
 * Anfangsinhalt einer Notiz als Y-Update. Der Zustand entsteht in einem Hilfsdokument, dessen clientID aus Notiz und
 * Inhalt abgeleitet ist: Zwei Geräte, die dieselbe Notiz unabhängig voneinander übernehmen, erzeugen bytegleiche
 * Einträge, die Yjs beim Zusammenführen als einen Satz behandelt (statt den Inhalt doppelt einzufügen). Diese
 * clientID wird nie zum Bearbeiten benutzt.
 */
export async function buildSeedUpdate(schema: Schema, id: string, json: object | null): Promise<Uint8Array> {
  const doc = new Y.Doc();
  if (json) {
    doc.clientID = await seedClientId(id, json);
    fillFragment(schema, json, doc.getXmlFragment(FIELD), id);
  }
  const update = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

export class SyncEngine {
  readonly index = new Y.Doc();
  private notes = this.index.getMap<Y.Map<unknown>>('notes');
  private docs = new Map<string, { doc: Y.Doc; awareness?: Awareness; refs: number; timer?: ReturnType<typeof setTimeout> }>();
  private lastSeq = 0;
  private conn: Connection | null = null;
  private status: SyncStatus = { conn: 'off', pending: 0, seeding: null };
  private listeners = new Set<() => void>();
  private inFlight = new Set<number>();
  private buffer: string[] = [];
  private catchingUp = false;
  private stopped = true;
  private attempts = 0;
  private deniedCode: 401 | 403 | 410 | null = null;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private chain: Promise<unknown> = Promise.resolve();
  private flushing = false;
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;
  private idCache = new Map<string, string>();
  private idToKey = new Map<string, string>();
  private pendingMeta = new Set<string>();
  /** Lokaler Sync-Zustand ist frisch (noch nie abgeglichen): bis zum Ende des ersten Abgleichs gewinnt neuere lokale Arbeit. */
  private fresh = false;
  /** Wird nach dem Laden des lokalen Zustands fertig – die App kann dann (auch offline) arbeiten. */
  ready: Promise<void> = Promise.resolve();

  constructor(private o: EngineOptions) {}

  // ---- Zustand ----------------------------------------------------------------------------------------------------

  getStatus = () => this.status;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  // ---- Start / Stopp ----------------------------------------------------------------------------------------------

  start() {
    this.stopped = false;
    this.ready = this.load();
    void this.ready.then(() => !this.stopped && this.connect());
    return this.ready;
  }

  private async load() {
    const state = await this.o.db.getDoc(INDEX);
    if (state) Y.applyUpdate(this.index, state, REMOTE);
    this.lastSeq = (await this.o.db.getMeta<number>('lastSeq')) ?? 0;
    this.fresh = this.lastSeq === 0;
    this.set({ pending: await this.o.db.outboxCount() });
    this.index.on('update', (update: Uint8Array, origin: unknown) => {
      this.schedulePersist(INDEX, this.index);
      if (origin !== REMOTE) void this.enqueue(INDEX, update);
    });
    this.notes.observeDeep((events, txn) => {
      if (txn.origin !== REMOTE) return;
      for (const e of events) {
        if (e.target === this.notes) for (const k of (e as Y.YMapEvent<unknown>).keysChanged) this.pendingMeta.add(k);
        else if (typeof e.path[0] === 'string') this.pendingMeta.add(e.path[0]);
      }
    });
  }

  /** Nach einer Ablehnung (z. B. nach dem Anmelden) erneut verbinden. */
  retry() {
    if (this.stopped || !this.deniedCode) return;
    this.deniedCode = null;
    this.attempts = 0;
    this.set({ denied: undefined });
    this.connect();
  }

  private deny(status: number) {
    this.deniedCode = status === 401 ? 401 : status === 410 ? 410 : 403;
    this.set({ conn: 'denied', denied: this.deniedCode });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.pauseTimer);
    for (const t of this.persistTimers.values()) clearTimeout(t);
    this.persistTimers.clear();
    this.conn?.close();
    this.conn = null;
    for (const d of this.docs.values()) {
      d.awareness?.destroy();
      d.doc.destroy();
    }
    this.docs.clear();
    // Offene Verbindung zur lokalen Sync-Datenbank schließen – sonst blockiert ihr Löschen (Sync trennen) für immer.
    this.o.db.close();
    this.set({ conn: 'off' });
  }

  // ---- Dokumente --------------------------------------------------------------------------------------------------

  private persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Zustand lokal sichern (im Hintergrund). Nach `stop()` ist die Datenbank zu – dann nichts mehr schreiben. */
  private persistDoc(docKey: string, doc: Y.Doc): Promise<void> {
    if (this.stopped) return Promise.resolve();
    return this.o.db.putDoc(docKey, Y.encodeStateAsUpdate(doc)).catch((err) => {
      if (!this.stopped) console.error('Mitschrift Sync: lokal speichern fehlgeschlagen', err);
    });
  }

  private schedulePersist(docKey: string, doc: Y.Doc) {
    if (this.stopped) return;
    clearTimeout(this.persistTimers.get(docKey));
    this.persistTimers.set(
      docKey,
      setTimeout(() => {
        this.persistTimers.delete(docKey);
        void this.persistDoc(docKey, doc);
      }, 300),
    );
  }

  /** Schreibt ausstehende Zustände sofort (z. B. vor dem Beenden oder in Tests). */
  async flushPersist() {
    for (const [key, t] of this.persistTimers) {
      clearTimeout(t);
      const d = key === INDEX ? this.index : this.docs.get(key)?.doc;
      if (d) await this.o.db.putDoc(key, Y.encodeStateAsUpdate(d));
    }
    this.persistTimers.clear();
  }

  private async loadDoc(docKey: string): Promise<{ doc: Y.Doc; awareness?: Awareness; refs: number }> {
    const cached = this.docs.get(docKey);
    if (cached) return cached;
    const doc = new Y.Doc();
    const state = await this.o.db.getDoc(docKey);
    const again = this.docs.get(docKey); // parallel geladen?
    if (again) return again;
    if (state) Y.applyUpdate(doc, state, REMOTE);
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      this.schedulePersist(docKey, doc);
      if (origin !== REMOTE) void this.enqueue(docKey, update);
    });
    const entry = { doc, refs: 0 };
    this.docs.set(docKey, entry);
    return entry;
  }

  private dropIfUnused(docKey: string) {
    const e = this.docs.get(docKey);
    if (!e || e.refs > 0) return;
    // Erst speichern, dann verwerfen – Notizen sollen nicht im Speicher liegen bleiben (20 000 Stück).
    clearTimeout(this.persistTimers.get(docKey));
    this.persistTimers.delete(docKey);
    void this.persistDoc(docKey, e.doc).then(() => {
      if (e.refs === 0 && this.docs.get(docKey) === e) {
        e.doc.destroy();
        this.docs.delete(docKey);
      }
    });
  }

  /** Öffnet das Y.Doc einer Notiz für den Editor (mit Präsenz). Die Notiz muss im Index stehen (siehe `seedNotes`). */
  async openNote(id: string): Promise<OpenNote> {
    await this.ready;
    const key = noteKey(id);
    const e = await this.loadDoc(key);
    e.refs++;
    if (!e.awareness) {
      const awareness = new Awareness(e.doc);
      e.awareness = awareness;
      awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        if (origin === REMOTE) return;
        const bytes = encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]);
        void this.sendAwareness(key, bytes);
      });
    }
    let released = false;
    return {
      doc: e.doc,
      awareness: e.awareness,
      release: () => {
        if (released) return;
        released = true;
        e.refs--;
        if (e.refs === 0 && e.awareness) {
          removeAwarenessStates(e.awareness, [e.doc.clientID], 'local');
          e.awareness.destroy();
          e.awareness = undefined;
        }
        this.dropIfUnused(key);
      },
    };
  }

  isOpen(id: string) {
    return (this.docs.get(noteKey(id))?.refs ?? 0) > 0;
  }

  hasNote(id: string) {
    return this.notes.has(id);
  }

  noteIds() {
    return [...this.notes.keys()];
  }

  getMeta(id: string): NoteMeta | null {
    const m = this.notes.get(id);
    return m ? (m.toJSON() as NoteMeta) : null;
  }

  /** Inhalt als Tiptap-JSON-String; leer, wenn das Dokument keinen Inhalt hat. */
  async readContent(id: string): Promise<string> {
    const e = await this.loadDoc(noteKey(id));
    const frag = e.doc.getXmlFragment(FIELD);
    const json = frag.length ? JSON.stringify(yXmlFragmentToProsemirrorJSON(frag)) : '';
    this.dropIfUnused(noteKey(id));
    return json;
  }

  /** Nur wenn das Dokument noch leer ist: Inhalt hineinschreiben (z. B. Import in eine schon synchronisierte Notiz). */
  async fillIfEmpty(id: string, content: string) {
    if (!this.hasNote(id) || this.isOpen(id)) return;
    const e = await this.loadDoc(noteKey(id));
    const frag = e.doc.getXmlFragment(FIELD);
    const json = contentToDocJson(content);
    // Nicht selbst ins Dokument schreiben (eigene zufällige clientID), sondern das deterministische Seed-Update einspielen.
    if (!frag.length && json) Y.applyUpdate(e.doc, await buildSeedUpdate(await this.o.schema(), id, json));
    this.dropIfUnused(noteKey(id));
  }

  /**
   * Ersetzt den Inhalt einer Notiz durch `content` (Änderung von außen, z. B. Datei in einem anderen Editor bearbeitet).
   * Yjs bekommt nur die Unterschiede (Diff), gleicher Inhalt ändert nichts. Auch bei geöffneter Notiz: Der Editor hängt am Y.Doc.
   */
  async replaceContent(id: string, content: string) {
    if (!this.hasNote(id)) return;
    const json = contentToDocJson(content);
    if (!json) return;
    const e = await this.loadDoc(noteKey(id));
    const schema = await this.o.schema();
    try {
      prosemirrorJSONToYXmlFragment(schema, json, e.doc.getXmlFragment(FIELD));
    } catch (err) {
      console.warn(`[Sync] Inhalt der Notiz ${id} ließ sich nicht übernehmen`, err);
    }
    this.dropIfUnused(noteKey(id));
  }

  /** Gibt den Inhalt der Notiz aus dem Bereich an den lokalen Speicher weiter (siehe `Applier.contentChanged`). */
  async pullContent(id: string) {
    if (!this.hasNote(id)) return;
    const e = await this.loadDoc(noteKey(id));
    await this.o.applier.contentChanged(id, e.doc);
    this.dropIfUnused(noteKey(id));
  }

  // ---- Metadaten --------------------------------------------------------------------------------------------------

  /** Setzt die Felder der Notiz im Index (nur wirklich geänderte). */
  setMeta(id: string, fields: Partial<NoteMeta>) {
    this.index.transact(() => {
      let m = this.notes.get(id);
      if (!m) {
        m = new Y.Map();
        this.notes.set(id, m);
      }
      for (const [k, v] of Object.entries(fields)) {
        if (JSON.stringify(m.get(k)) !== JSON.stringify(v)) m.set(k, v);
      }
    }, 'local');
  }

  // ---- Seeding ----------------------------------------------------------------------------------------------------

  /**
   * Legt Notizen, die noch nicht im Index stehen, als Dokumente an und lädt sie hoch. Notizen, die der Index schon
   * kennt, werden nie angefasst – so entsteht kein doppelter Inhalt, wenn ein zweites Gerät beitritt.
   */
  async seedNotes(notes: Note[], progress = true) {
    const todo = notes.filter((n) => !this.notes.has(n.id));
    if (!todo.length) return;
    const schema = await this.o.schema();
    for (let i = 0; i < todo.length; i += SEED_BATCH) {
      const batch = todo.slice(i, i + SEED_BATCH).filter((n) => !this.notes.has(n.id));
      const items: { docKey: string; state: Uint8Array }[] = [];
      for (const n of batch) {
        items.push({ docKey: noteKey(n.id), state: await buildSeedUpdate(schema, n.id, contentToDocJson(n.content)) });
      }
      await this.o.db.putMany(items);
      this.set({ pending: this.status.pending + items.length });
      this.index.transact(() => {
        for (const n of batch) this.setMeta(n.id, metaOf(n));
      }, 'local');
      if (progress) this.set({ seeding: { done: Math.min(i + SEED_BATCH, todo.length), total: todo.length } });
      // UI nicht blockieren.
      await new Promise((r) => setTimeout(r, 0));
    }
    this.set({ seeding: null });
    void this.flush();
  }

  // ---- Senden -----------------------------------------------------------------------------------------------------

  private async docId(docKey: string) {
    let id = this.idCache.get(docKey);
    if (!id) {
      id = await docIdFor(this.o.keys, docKey);
      this.idCache.set(docKey, id);
      this.idToKey.set(id, docKey);
    }
    return id;
  }

  /**
   * Entschlüsselt eine Nachricht. Fehlt ihre Schlüssel-Version (neu rotiert, Gerät war offline), wird einmal beim Server
   * nachgefragt; fehlt sie danach noch (z. B. weil dieses Konto entfernt wurde), wirft es `MissingKeyError`.
   */
  private async open(data: Uint8Array): Promise<Uint8Array> {
    try {
      return await decrypt(this.o.keys, data);
    } catch (e) {
      if (!(e instanceof MissingKeyError) || !this.o.keys.refresh) throw e;
      await this.o.keys.refresh().catch(() => undefined);
      return decrypt(this.o.keys, data);
    }
  }

  private async enqueue(docKey: string, update: Uint8Array) {
    await this.o.db.addOutbox(docKey, update);
    this.set({ pending: this.status.pending + 1 });
    void this.flush();
  }

  /** Schickt alles aus der Warteschlange, sobald verbunden. Bestätigungen lösen die nächste Runde aus. */
  async flush() {
    if (!this.conn || this.status.conn !== 'online' || this.flushing || this.status.paused) return;
    this.flushing = true;
    try {
      const rows = await this.o.db.outboxBatch(100);
      for (const r of rows) {
        if (this.inFlight.has(r.key) || !this.conn) continue;
        this.inFlight.add(r.key);
        const data = toBase64(await encrypt(this.o.keys, pack(r.docKey, r.update)));
        this.conn?.send(JSON.stringify({ t: 'update', id: r.key, docId: await this.docId(r.docKey), data }));
      }
    } finally {
      this.flushing = false;
    }
  }

  private async onAck(id: number) {
    if (!this.inFlight.delete(id)) return;
    await this.o.db.deleteOutbox(id);
    this.set({ pending: Math.max(0, this.status.pending - 1) });
    if (this.inFlight.size === 0) void this.flush();
  }

  private async sendAwareness(docKey: string, bytes: Uint8Array) {
    if (!this.conn || this.status.conn !== 'online') return;
    const data = toBase64(await encrypt(this.o.keys, pack(docKey, bytes)));
    this.conn?.send(JSON.stringify({ t: 'aware', data })); // die Verbindung kann während des Verschlüsselns weggefallen sein
  }

  // ---- Verbinden --------------------------------------------------------------------------------------------------

  private connect() {
    if (this.stopped) return;
    // Pausiert der Server noch, meldet er es gleich nach dem Verbinden wieder (`notice`).
    this.set({ conn: 'connecting', paused: false });
    this.buffer = [];
    this.catchingUp = true;
    let conn: Connection;
    try {
      conn = this.o.transport.connect({
        onOpen: () => {
          this.catchUp()
            .then(async () => {
              if (this.conn !== conn) return;
              this.catchingUp = false;
              this.attempts = 0;
              const buffered = this.buffer;
              this.buffer = [];
              for (const t of buffered) await this.onMessage(t);
              this.set({ conn: 'online' });
              void this.flush();
              void this.afterFirstSync();
            })
            .catch((err) => {
              if (isDenied(err)) this.deny(err.status);
              conn.close();
            });
        },
        onDenied: (status) => {
          if (this.conn !== conn) return;
          this.deny(status);
          conn.close();
        },
        onMessage: (t) => {
          if (this.catchingUp) this.buffer.push(t);
          else void this.onMessage(t);
        },
        onClose: () => {
          if (this.conn !== conn) return;
          this.conn = null;
          this.inFlight.clear();
          this.catchingUp = false;
          if (this.deniedCode) return;
          this.set({ conn: 'offline' });
          this.scheduleReconnect();
        },
      });
    } catch {
      this.set({ conn: 'offline' });
      this.scheduleReconnect();
      return;
    }
    this.conn = conn;
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    const table = this.o.backoff ?? BACKOFF;
    const delay = table[Math.min(this.attempts++, table.length - 1)];
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  /** Alles seit `lastSeq` holen und anwenden. */
  private async catchUp() {
    for (;;) {
      const { updates, more } = await this.o.transport.fetchUpdates(this.lastSeq, PAGE);
      if (updates.length) await this.applyRemote(updates);
      if (!more) break;
    }
  }

  private async afterFirstSync() {
    if (this.o.listNotes && !(await this.o.db.getMeta('seeded'))) {
      await this.seedNotes(await this.o.listNotes());
      await this.o.db.putMeta('seeded', true);
    }
    try {
      await this.o.reconcile?.();
    } catch (err) {
      if (!this.stopped) console.error('Mitschrift Sync: Abgleich mit dem Speicher', err);
    } finally {
      this.fresh = false;
    }
  }

  private async onMessage(text: string) {
    let msg: { t: string; id?: number; seq?: number; docId?: string; data?: string; kind?: string; code?: string };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.t === 'ack' && typeof msg.id === 'number') await this.onAck(msg.id);
    else if (msg.t === 'update' && msg.seq != null && msg.docId && msg.data) await this.applyRemote([{ seq: msg.seq, docId: msg.docId, data: msg.data }]);
    else if (msg.t === 'aware' && msg.data) await this.applyAwareness(msg.data);
    else if (msg.t === 'notice' && msg.kind === 'paused') this.pause();
    else if (msg.t === 'error' && msg.code === 'paused') {
      // Die Änderung bleibt in der Warteschlange und geht später raus.
      if (typeof msg.id === 'number') this.inFlight.delete(msg.id);
      this.pause();
    } else if (msg.t === 'notice' && typeof msg.kind === 'string') this.o.onNotice?.(msg.kind);
  }

  /** Server nimmt nichts an (Abo abgelaufen): nicht weiter senden, nach einer Minute neu verbinden und nachsehen, ob es wieder geht. */
  private pause() {
    if (this.status.paused) return;
    this.set({ paused: true });
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => this.conn?.close(), PAUSE_RETRY_MS);
  }

  private async applyAwareness(data: string) {
    try {
      const { docKey, payload } = unpack(await this.open(fromBase64(data)));
      const e = this.docs.get(docKey);
      if (e?.awareness) applyAwarenessUpdate(e.awareness, payload, REMOTE);
    } catch {
      /* fremde oder kaputte Nachricht */
    }
  }

  /** Wendet Server-Updates an (nacheinander) und merkt sich die Position im Log. */
  private applyRemote(updates: WireUpdate[]): Promise<void> {
    const run = async () => {
      const initial = this.fresh;
      const byDoc = new Map<string, Uint8Array[]>();
      for (const u of updates) {
        try {
          const { docKey, payload } = unpack(await this.open(fromBase64(u.data)));
          this.idToKey.set(u.docId, docKey);
          const list = byDoc.get(docKey) ?? [];
          list.push(payload);
          byDoc.set(docKey, list);
        } catch {
          /* nicht entschlüsselbar: falscher Schlüssel oder beschädigt – überspringen */
        }
      }
      for (const [docKey, list] of byDoc) {
        if (docKey === INDEX) {
          this.index.transact(() => list.forEach((p) => Y.applyUpdate(this.index, p, REMOTE)), REMOTE);
          continue;
        }
        const e = await this.loadDoc(docKey);
        e.doc.transact(() => list.forEach((p) => Y.applyUpdate(e.doc, p, REMOTE)), REMOTE);
        if (e.refs === 0) {
          await this.o.applier.contentChanged(idOf(docKey), e.doc, { initial });
          this.dropIfUnused(docKey);
        }
      }
      if (this.pendingMeta.size) {
        const ids = [...this.pendingMeta];
        this.pendingMeta.clear();
        await this.o.applier.metaChanged(ids, { initial });
      }
      const last = updates[updates.length - 1].seq;
      if (last > this.lastSeq) {
        this.lastSeq = last;
        await this.o.db.putMeta('lastSeq', last);
      }
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  // ---- Verdichten -------------------------------------------------------------------------------------------------

  /** Ersetzt die bisherigen Server-Zeilen eines Dokuments durch einen Schnappschuss (nur bis zur bekannten Position). */
  async compact(docKey: string) {
    if (!this.conn || this.status.conn !== 'online') return;
    // Erst alles Neue holen: Nur was ich bis `lastSeq` angewendet habe, darf der Schnappschuss ersetzen
    // (eigene Bestätigungen beweisen nicht, dass auch fremde Zeilen davor schon angewendet sind).
    await this.catchUp();
    const upTo = this.lastSeq;
    const e = docKey === INDEX ? { doc: this.index } : await this.loadDoc(docKey);
    const data = toBase64(await encrypt(this.o.keys, pack(docKey, Y.encodeStateAsUpdate(e.doc))));
    await this.o.transport.compact(await this.docId(docKey), upTo, data);
    if (docKey !== INDEX) this.dropIfUnused(docKey);
  }

  /** Für Tests und die Einstellungen. */
  get position() {
    return this.lastSeq;
  }
}

export function metaOf(n: Note): NoteMeta {
  return {
    title: n.title,
    parentId: n.parentId ?? null,
    folder: n.folder,
    tags: n.tags,
    starred: n.starred,
    template: !!n.template,
    props: n.props ?? {},
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    deleted: false,
  };
}
