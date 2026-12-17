/**
 * Link-Freigabe (Phase 5): eine Notiz per Link teilen, Ende-zu-Ende-verschlüsselt, auch für Personen ohne Konto.
 *
 * Jede Freigabe ist ein eigener kleiner Sync-Raum (Durable Object `ShareDO`) mit genau einem Dokument. Der Schlüssel `K_s` steht
 * nur im Fragment des Links (`/s/<id>#k=<K_s>` zum Lesen, `…&w=<Schreib-Geheimnis>` zum Bearbeiten) und kommt nie zum Server.
 * Verschlüsselt wird mit denselben Bausteinen wie bei Bereichen (HKDF → AES-GCM, HMAC-Dokument-ID); die Freigabe ist ein
 * „Bereich“ mit einem Schlüssel in Version 1.
 *
 * Teilen gehört dem Konto (nicht einem Sync-Bereich): Der Besitzer teilt eine Notiz (`note`, ein Dokument) oder einen Ordner (`folder`: eine
 * Notiz samt allen Unterseiten, auch späteren; ein Dokument `s` als Verzeichnis plus je Notiz ein Dokument `n:<ID>`).
 * Zugriff: nur Eingeladene (Schlüssel für ihr Konto versiegelt) · jeder mit dem Link lesen · jeder mit dem Link bearbeiten.
 */
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { KeyRing, decrypt, docIdFor, encrypt, fromBase64, generateSecret, generateSpaceId, pack, toBase64, unpack } from './crypto';
import { HttpStatusError, type Connection, type Transport } from './transport';

/** Schlüssel des einen Dokuments im Freigabe-Raum (der Raum kennt die Notiz-ID des Bereichs nicht). */
export const SHARE_DOC_KEY = 's';
/** Der Inhalt liegt wie bei Notizen im XML-Fragment `default`; der Titel in der Map `meta`. */
export const SHARE_META = 'meta';

export type ShareRole = 'read' | 'edit';
export type ShareKind = 'note' | 'folder';
/** `invited`: nur eingeladene Personen · `link_read` / `link_edit`: jeder mit dem Link. */
export type ShareAccess = 'invited' | 'link_read' | 'link_edit';
export type MemberRole = 'viewer' | 'editor';

/** Verzeichnis eines Ordner-Raums: Dokument `s` (Map `tree`: Notiz-ID → Eintrag) und je Notiz ein Dokument `n:<ID>`. */
export const SHARE_TREE = 'tree';
export const shareNoteKey = (noteId: string) => `n:${noteId}`;
export interface TreeEntry {
  title: string;
  parentId: string | null;
}

/**
 * Eintrag der Besitzer-Geräte (`ShareRegistry`, Schlüssel = Freigabe-ID): welche Notiz/welcher Ordner eines Vaults geteilt wird, mit Schlüssel.
 * Felder ohne Angabe (Altbestand aus der Zeit der Link-Freigaben): `kind` = note, `access` aus `role`, `keyVersion` = 1.
 */
export interface ShareEntry {
  /** Notiz-ID (bei einem Ordner: die oberste Notiz). */
  noteId: string;
  /** Freigabe-Schlüssel `K_s` (base64url, 32 Byte). */
  key: string;
  /** Nur bei Bearbeiten-Links. */
  writeSecret?: string;
  role: ShareRole;
  createdAt: number;
  kind?: ShareKind;
  access?: ShareAccess;
  keyVersion?: number;
}

export const entryKind = (e: ShareEntry): ShareKind => e.kind ?? 'note';
export const entryAccess = (e: ShareEntry): ShareAccess => e.access ?? (e.role === 'edit' ? 'link_edit' : 'link_read');
export const entryVersion = (e: ShareEntry) => e.keyVersion ?? 1;

export interface ShareLink {
  shareId: string;
  key: string;
  writeSecret?: string;
  keyVersion?: number;
}

const B64URL = /^[A-Za-z0-9_-]+$/;

export function newShareCredentials(role: ShareRole): { shareId: string; key: string; writeSecret?: string } {
  return { shareId: generateSpaceId(), key: generateSecret(), ...(role === 'edit' ? { writeSecret: generateSecret() } : {}) };
}

/** SHA-256 (hex) des Schreib-Geheimnisses – das Einzige, was der Server davon aufbewahrt. */
export async function hashWriteSecret(secret: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `https://notes.maltee.dev/s/<id>#k=<Schlüssel>[&w=<Schreib-Geheimnis>][&v=<Version>]` – alles Geheime nach dem `#`, das nie an einen Server geht. */
export function buildShareUrl(l: ShareLink, origin: string): string {
  return `${origin}/s/${l.shareId}#k=${l.key}${l.writeSecret ? `&w=${l.writeSecret}` : ''}${l.keyVersion && l.keyVersion > 1 ? `&v=${l.keyVersion}` : ''}`;
}

/** Link für „nur Eingeladene“: ohne Schlüssel (der steckt versiegelt im Konto der Eingeladenen). */
export const buildInvitedUrl = (shareId: string, origin: string) => `${origin}/s/${shareId}`;

/** Freigabe-ID aus dem Pfad `/s/<id>`. */
export function parseSharePath(pathname: string): string | null {
  const m = /^\/s\/([A-Za-z0-9_-]{22})\/?$/.exec(pathname);
  return m ? m[1] : null;
}

/** Schlüssel und Schreib-Geheimnis aus dem Fragment (`#k=…&w=…`); `null`, wenn der Schlüssel fehlt oder offensichtlich kaputt ist. */
export function parseShareFragment(hash: string): { key: string; writeSecret?: string; keyVersion?: number } | null {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const key = p.get('k');
  const w = p.get('w');
  if (!key || !/^[A-Za-z0-9_-]{43}$/.test(key)) return null;
  if (w !== null && !/^[A-Za-z0-9_-]{43}$/.test(w)) return null;
  const v = Number(p.get('v'));
  return { key, ...(w ? { writeSecret: w } : {}), ...(Number.isInteger(v) && v > 1 && v < 10_000 ? { keyVersion: v } : {}) };
}

export const validShareEntry = (e: unknown): e is ShareEntry => {
  const x = e as Partial<ShareEntry> | null;
  return !!x && typeof x.noteId === 'string' && (x.kind === undefined || x.kind === 'note' || x.kind === 'folder') && typeof x.key === 'string' && B64URL.test(x.key) && (x.role === 'read' || x.role === 'edit') && (x.role === 'read' || typeof x.writeSecret === 'string');
};

export async function shareKeyRing(key: string): Promise<KeyRing> {
  return KeyRing.fromSecrets({ 1: key });
}

// ---- Verbindung ---------------------------------------------------------------------------------------------------------

export interface ShareTransport extends Transport {
  /** Rolle laut Server (nach dem Ticket): `editor` darf schreiben. */
  role(): 'viewer' | 'editor' | null;
  /** Art der Freigabe laut Server (nach dem Ticket). */
  kind?(): ShareKind | null;
}

/**
 * HTTP + WebSocket zu einer Freigabe. Besucher kommen ohne Anmeldung (`relay: false`, ohne Cookies); Geräte von Mitgliedern, die
 * zwischen Bereich und Freigabe vermitteln (`relay: true`), melden sich mit ihrer Anmeldung. Das Ticket (60 s, signiert) trägt die Rolle.
 * Der Schlüssel der Freigabe wird nie gesendet; das Schreib-Geheimnis nur im Ticket-Aufruf.
 */
export function httpShareTransport(
  shareId: string,
  base: { http: string; ws: string },
  o: { writeSecret?: string; /** Besitzer-Gerät */ relay?: boolean; /** eingeladene Person (angemeldet) */ member?: boolean; keyVersion?: number; headers?: () => Record<string, string> } = {},
): ShareTransport {
  const root = `/api/shares/${encodeURIComponent(shareId)}`;
  let ticket = '';
  let role: 'viewer' | 'editor' | null = null;
  let kind: ShareKind | null = null;
  const signedIn = !!(o.relay || o.member);
  const credentials: RequestCredentials = signedIn ? 'include' : 'omit';
  const getTicket = async () => {
    const res = await fetch(`${base.http}${root}/ticket`, {
      method: 'POST',
      credentials,
      headers: { 'Content-Type': 'application/json', ...(signedIn ? (o.headers?.() ?? {}) : {}) },
      body: JSON.stringify({
        ...(o.writeSecret ? { writeSecret: o.writeSecret } : {}),
        ...(o.relay ? { relay: true } : {}),
        ...(o.member ? { member: true } : {}),
        ...(o.keyVersion && o.keyVersion > 1 ? { keyVersion: o.keyVersion } : {}),
      }),
    });
    if (!res.ok) throw new HttpStatusError(res.status, ((await res.json().catch(() => ({}))) as { code?: string }).code);
    const j = (await res.json()) as { ticket: string; role: 'viewer' | 'editor'; kind?: ShareKind };
    ticket = j.ticket;
    role = j.role;
    kind = j.kind ?? 'note';
  };
  return {
    role: () => role,
    kind: () => kind,
    async fetchUpdates(since, limit) {
      const res = await fetch(`${base.http}${root}/updates?since=${since}&limit=${limit}&ticket=${encodeURIComponent(ticket)}`, { credentials: 'omit' });
      // 401: Ticket abgelaufen – kein Verbot, die Sitzung verbindet neu.
      if (res.status === 401) throw new Error('Ticket abgelaufen');
      if (!res.ok) throw new HttpStatusError(res.status);
      return res.json();
    },
    async compact() {
      throw new Error('Freigaben werden nicht verdichtet');
    },
    connect(h) {
      let ws: WebSocket | null = null;
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        h.onClose();
      };
      void (async () => {
        await getTicket();
        if (closed) return;
        const sock = new WebSocket(`${base.ws}${root}/ws?ticket=${encodeURIComponent(ticket)}`);
        ws = sock;
        sock.onopen = () => h.onOpen();
        sock.onmessage = (e) => typeof e.data === 'string' && h.onMessage(e.data);
        sock.onclose = finish;
        sock.onerror = () => sock.close();
      })().catch((err) => {
        if (closed) return;
        if (err instanceof HttpStatusError && [401, 403, 404, 409, 410].includes(err.status)) h.onDenied(err.status, err.code);
        else finish();
      });
      const conn: Connection = {
        send: (t) => ws?.readyState === WebSocket.OPEN && ws.send(t),
        close: () => {
          if (ws) ws.close();
          else finish();
        },
      };
      return conn;
    },
  };
}

// ---- Sitzung ------------------------------------------------------------------------------------------------------------

/**
 * `connecting` · `online` · `offline` (Netz weg, versucht es weiter) · `revoked` (Link widerrufen) · `not-found` · `denied`
 * (Bearbeiten-Link ungültig bzw. keine Berechtigung) · `bad-key` (der Schlüssel im Link passt nicht zu den Daten).
 */
export type ShareConn = 'connecting' | 'online' | 'offline' | 'revoked' | 'not-found' | 'denied' | 'bad-key' | 'invite-only';

export interface ShareStatus {
  conn: ShareConn;
  /** Rolle laut Server (erst nach dem ersten Verbinden bekannt). */
  role: 'viewer' | 'editor' | null;
  /** Bereich des Besitzers pausiert (Abo abgelaufen): Lesen geht, Änderungen bleiben auf diesem Gerät. */
  paused: boolean;
  /** Mindestens einmal vollständig aufgeholt: der Inhalt ist da. */
  synced: boolean;
  /** Nicht bestätigte Änderungen. */
  pending: number;
  error?: string;
}

const REMOTE = Symbol('share-remote');
const BACKOFF = [1000, 2000, 5000, 10000, 30000];
const PAGE = 500;
const PAUSE_RETRY_MS = 60_000;

export interface ShareSessionOptions {
  keys: KeyRing;
  transport: ShareTransport;
  /** Zum Testen kürzer. */
  backoff?: number[];
  /** Läuft jedes Mal nach dem Aufholen (und nach dem Anwenden gepufferter Nachrichten), z. B. um den Stand mit dem Vault abzugleichen. */
  onSynced?: () => void;
  /** Mehrere Dokumente im Raum (Ordner). Ohne Angabe entscheidet die Art laut Server (nach dem Ticket). */
  multi?: boolean;
}

/**
 * Hält die Y.Docs einer Freigabe aktuell: holt alles Neue, wendet Live-Änderungen an und sendet lokale Änderungen
 * (Bearbeiter und vermittelnde Geräte). Betrachter schreiben nie und senden keine Präsenz. Nichts wird lokal gespeichert.
 * Eine Notiz-Freigabe hat ein Dokument (`doc`); ein Ordner weitere je Notiz (`getDoc(shareNoteKey(id))`, entstehen beim Empfang).
 */
export class ShareSession {
  private docs = new Map<string, Y.Doc>();
  private awarenesses = new Map<string, Awareness>();
  private docListeners = new Set<() => void>();
  private status: ShareStatus = { conn: 'connecting', role: null, paused: false, synced: false, pending: 0 };
  private listeners = new Set<() => void>();
  private conn: Connection | null = null;
  private stopped = true;
  private lastSeq = 0;
  private attempts = 0;
  private catchingUp = false;
  private buffer: string[] = [];
  private pending = new Map<number, { docKey: string; update: Uint8Array }>();
  private nextId = 1;
  private chain: Promise<unknown> = Promise.resolve();
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private pauseTimer?: ReturnType<typeof setTimeout>;
  private okDecrypts = 0;
  private failedDecrypts = 0;
  private idCache = new Map<string, string>();

  constructor(private o: ShareSessionOptions) {
    this.getDoc(SHARE_DOC_KEY);
    this.awarenessFor(SHARE_DOC_KEY);
  }

  /** Das Hauptdokument (Notiz bzw. Verzeichnis des Ordners). */
  get doc(): Y.Doc {
    return this.docs.get(SHARE_DOC_KEY)!;
  }
  get awareness(): Awareness {
    return this.awarenessFor(SHARE_DOC_KEY);
  }

  /** Dokument zu einem Schlüssel (legt es an, wenn es das noch nicht gibt). */
  getDoc(docKey: string): Y.Doc {
    let doc = this.docs.get(docKey);
    if (doc) return doc;
    doc = new Y.Doc();
    this.docs.set(docKey, doc);
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      const id = this.nextId++;
      this.pending.set(id, { docKey, update });
      this.set({ pending: this.pending.size });
      void this.flush();
    });
    for (const l of this.docListeners) l();
    return doc;
  }

  hasDoc(docKey: string) {
    return this.docs.has(docKey);
  }

  docKeys(): string[] {
    return [...this.docs.keys()];
  }

  /** Ruft `cb`, wenn ein neues Dokument im Raum auftaucht (Ordner: neue Notiz). */
  onDocs(cb: () => void): () => void {
    this.docListeners.add(cb);
    return () => this.docListeners.delete(cb);
  }

  awarenessFor(docKey: string): Awareness {
    let a = this.awarenesses.get(docKey);
    if (a) return a;
    a = new Awareness(this.getDoc(docKey));
    this.awarenesses.set(docKey, a);
    const aw = a;
    aw.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === REMOTE) return;
      void this.sendAwareness(docKey, aw, encodeAwarenessUpdate(aw, [...added, ...updated, ...removed]));
    });
    // Betrachter sind unsichtbar: kein eigener Präsenz-Zustand (nur Bearbeiter, sobald die Rolle bekannt ist).
    aw.setLocalState(this.status.role === 'editor' && this.status.conn === 'online' ? {} : null);
    return aw;
  }

  getStatus = () => this.status;
  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  private set(patch: Partial<ShareStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  get canWrite() {
    return this.status.role === 'editor' && !this.status.paused;
  }

  /** Art laut Server (erst nach dem ersten Verbinden bekannt). */
  get kind(): ShareKind | null {
    return this.o.transport.kind?.() ?? null;
  }

  private get multi() {
    return this.o.multi ?? this.kind === 'folder';
  }

  /** Titel aus dem Raum (vom vermittelnden Gerät gesetzt), sonst leer. */
  get title(): string {
    return String(this.doc.getMap(SHARE_META).get('title') ?? '');
  }

  /** Verzeichnis eines Ordners: Notiz-ID → Eintrag. */
  get tree(): Y.Map<TreeEntry> {
    return this.doc.getMap<TreeEntry>(SHARE_TREE);
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.pauseTimer);
    for (const a of this.awarenesses.values()) {
      removeAwarenessStates(a, [a.doc.clientID], 'local');
      a.destroy();
    }
    this.awarenesses.clear();
    this.conn?.close();
    this.conn = null;
    for (const d of this.docs.values()) d.destroy();
    this.docs.clear();
  }

  /** Eigene Präsenz (Cursor) – nur Bearbeiter dürfen sie senden; Betrachter bleiben unsichtbar. */
  private async sendAwareness(docKey: string, aw: Awareness, bytes: Uint8Array) {
    if (!this.conn || this.status.conn !== 'online' || this.status.role !== 'editor' || aw.getLocalState() === null) return;
    const data = toBase64(await encrypt(this.o.keys, pack(docKey, bytes)));
    this.conn?.send(JSON.stringify({ t: 'aware', data }));
  }

  private async docId(docKey: string) {
    let id = this.idCache.get(docKey);
    if (!id) {
      id = await docIdFor(this.o.keys, docKey);
      this.idCache.set(docKey, id);
    }
    return id;
  }

  private connect() {
    if (this.stopped) return;
    this.set({ conn: this.status.synced ? 'offline' : 'connecting', paused: false });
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
              if (this.failedDecrypts > 0 && this.okDecrypts === 0) return this.fail('bad-key', 'Der Schlüssel im Link passt nicht zu dieser Freigabe.');
              this.attempts = 0;
              const buffered = this.buffer;
              this.buffer = [];
              for (const t of buffered) await this.onMessage(t);
              const role = this.o.transport.role();
              // Nur Bearbeiter haben Präsenz (Cursor); `setLocalStateField` der Cursor-Erweiterung greift erst bei einem Zustand ≠ null.
              if (role === 'editor') for (const a of this.awarenesses.values()) if (a.getLocalState() === null) a.setLocalState({});
              this.set({ conn: 'online', role, synced: true });
              this.o.onSynced?.();
              void this.flush();
            })
            .catch(() => conn.close());
        },
        onDenied: (status, code) => {
          if (this.conn !== conn) return;
          this.fail(status === 410 ? 'revoked' : status === 404 ? 'not-found' : code === 'invite_only' ? 'invite-only' : 'denied');
          conn.close();
        },
        onMessage: (t) => {
          if (this.catchingUp) this.buffer.push(t);
          else void this.onMessage(t);
        },
        onClose: () => {
          if (this.conn !== conn) return;
          this.conn = null;
          this.catchingUp = false;
          if (this.stopped || this.terminal()) return;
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

  private terminal() {
    return ['revoked', 'not-found', 'denied', 'bad-key', 'invite-only'].includes(this.status.conn);
  }

  private fail(conn: ShareConn, error?: string) {
    this.set({ conn, error });
    clearTimeout(this.reconnectTimer);
    const c = this.conn;
    this.conn = null;
    c?.close();
  }

  private scheduleReconnect() {
    if (this.stopped) return;
    const table = this.o.backoff ?? BACKOFF;
    this.reconnectTimer = setTimeout(() => this.connect(), table[Math.min(this.attempts++, table.length - 1)]);
  }

  private async catchUp() {
    for (;;) {
      const { updates, more } = await this.o.transport.fetchUpdates(this.lastSeq, PAGE);
      if (updates.length) await this.applyRemote(updates);
      if (!more) break;
    }
  }

  /** Alles senden, was der Server noch nicht bestätigt hat (nur Bearbeiter, nicht pausiert). */
  async flush() {
    if (!this.conn || this.status.conn !== 'online' || !this.canWrite) return;
    for (const [id, { docKey, update }] of [...this.pending]) {
      if (!this.conn) return;
      const docId = await this.docId(docKey);
      const data = toBase64(await encrypt(this.o.keys, pack(docKey, update)));
      // Die Verbindung kann während des Verschlüsselns weggefallen sein.
      this.conn?.send(JSON.stringify({ t: 'update', id, docId, data }));
    }
  }

  private async onMessage(text: string) {
    let msg: { t: string; id?: number; seq?: number; docId?: string; data?: string; kind?: string; code?: string; message?: string };
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.t === 'ack' && typeof msg.id === 'number') {
      this.pending.delete(msg.id);
      this.set({ pending: this.pending.size });
    } else if (msg.t === 'update' && msg.seq != null && msg.docId && msg.data) await this.applyRemote([{ seq: msg.seq, docId: msg.docId, data: msg.data }]);
    else if (msg.t === 'aware' && msg.data) await this.applyAwareness(msg.data);
    else if (msg.t === 'notice' && msg.kind === 'paused') this.pause();
    else if (msg.t === 'error') {
      if (msg.code === 'paused') this.pause();
      else if (typeof msg.id === 'number') {
        // Abgelehnte Änderung (Nur Lesezugriff, Raum voll …): nicht endlos wiederholen.
        this.pending.delete(msg.id);
        this.set({ pending: this.pending.size, error: msg.message });
      }
    }
  }

  /** Der Server nimmt keine Änderungen an: Änderungen bleiben in der Warteschlange; nach einer Minute wird nachgesehen, ob es wieder geht. */
  private pause() {
    if (this.status.paused) return;
    this.set({ paused: true });
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => this.conn?.close(), PAUSE_RETRY_MS);
  }

  private async applyAwareness(data: string) {
    try {
      const { docKey, payload } = unpack(await decrypt(this.o.keys, fromBase64(data)));
      if (this.docs.has(docKey)) applyAwarenessUpdate(this.awarenessFor(docKey), payload, REMOTE);
    } catch {
      /* fremd oder kaputt */
    }
  }

  /** Wendet Server-Updates an (nacheinander). Was sich nicht entschlüsseln lässt, wird gezählt (falscher Schlüssel) und übersprungen. */
  private applyRemote(updates: { seq: number; docId: string; data: string }[]): Promise<void> {
    const run = async () => {
      const payloads: { docKey: string; payload: Uint8Array }[] = [];
      for (const u of updates) {
        try {
          const { docKey, payload } = unpack(await decrypt(this.o.keys, fromBase64(u.data)));
          this.okDecrypts++;
          // Eine Notiz-Freigabe hat nur ein Dokument; fremde Schlüssel werden übersprungen.
          if (docKey === SHARE_DOC_KEY || this.multi || this.docs.has(docKey)) payloads.push({ docKey, payload });
        } catch {
          this.failedDecrypts++;
        }
      }
      if (payloads.length) {
        for (const { docKey, payload } of payloads) Y.applyUpdate(this.getDoc(docKey), payload, REMOTE);
      }
      const last = updates[updates.length - 1].seq;
      if (last > this.lastSeq) this.lastSeq = last;
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /** Für den Abgleich mit dem Vault: das Update-Origin der Server-Änderungen. */
  static readonly REMOTE = REMOTE;
}
