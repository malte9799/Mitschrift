/**
 * Vermittlung zwischen dem Bereich und seinen Link-Freigaben (Phase 5).
 *
 * Die Notiz bleibt in ihrem Bereich. Jedes Mitglieder-Gerät mit Schreibrecht, dessen Sync läuft (Notiz offen oder im Hintergrund),
 * spiegelt Yjs-Änderungen in beide Richtungen zwischen dem Notiz-Dokument des Bereichs und dem Dokument der Freigabe. Yjs-Updates
 * sind idempotent: mehrere vermittelnde Geräte stören sich nicht (ein bekanntes Update ändert nichts und löst nichts aus).
 * Die Liste der Freigaben steht verschlüsselt im Index des Bereichs (`shares`, Schlüssel = Freigabe-ID), so kann jedes Mitglieder-Gerät
 * vermitteln und widerrufen. Ist gerade kein Gerät online, sehen Besucher den letzten Stand, und Änderungen von Bearbeitern bleiben
 * im Freigabe-Raum, bis ein Gerät zurückkommt.
 */
import * as Y from 'yjs';
import type { OpenNote } from './engine';
import { SHARE_META, ShareSession, shareKeyRing, validShareEntry, type ShareEntry, type ShareTransport } from './share';

const RELAY_OUT = Symbol('relay-to-share');
const RELAY_IN = Symbol('relay-to-space');

export const sharesMap = (index: Y.Doc) => index.getMap<ShareEntry>('shares');

/** Alle gültigen Einträge im Index (Freigabe-ID → Eintrag). */
export function listShares(index: Y.Doc): { shareId: string; entry: ShareEntry }[] {
  const out: { shareId: string; entry: ShareEntry }[] = [];
  sharesMap(index).forEach((entry, shareId) => {
    if (validShareEntry(entry)) out.push({ shareId, entry });
  });
  return out;
}

export function addShareEntry(index: Y.Doc, shareId: string, entry: ShareEntry) {
  index.transact(() => sharesMap(index).set(shareId, entry), 'local');
}

export function removeShareEntry(index: Y.Doc, shareId: string) {
  index.transact(() => sharesMap(index).delete(shareId), 'local');
}

/** Ruft `cb`, wenn sich die Liste der Freigaben ändert (auch durch andere Geräte). Gibt die Abmeldung zurück. */
export function observeShares(index: Y.Doc, cb: () => void): () => void {
  const map = sharesMap(index);
  map.observe(cb);
  return () => map.unobserve(cb);
}

/** Was die Vermittlung vom Sync braucht (SyncEngine passt; Tests geben Attrappen). */
export interface RelayEngine {
  index: Y.Doc;
  ready: Promise<void>;
  hasNote(id: string): boolean;
  getMeta(id: string): { title: string } | null;
  openNote(id: string): Promise<OpenNote>;
}

export interface RelayOptions {
  engine: RelayEngine;
  transport: (shareId: string, entry: ShareEntry) => ShareTransport;
  /** Nur Geräte mit Schreibrecht im Bereich vermitteln. */
  canRelay: () => boolean;
  backoff?: number[];
}

interface Active {
  entry: ShareEntry;
  session?: ShareSession;
  open?: OpenNote;
  off: (() => void)[];
  cancelled: boolean;
}

export class ShareRelay {
  private active = new Map<string, Active>();
  /** Freigaben, die der Server uns verweigert (kein Schreibrecht o. Ä.): nicht noch einmal versuchen, bis der Eintrag sich ändert. */
  private skip = new Set<string>();
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private offIndex?: () => void;

  constructor(private o: RelayOptions) {}

  start() {
    this.stopped = false;
    const onIndex = () => this.schedule();
    this.o.engine.index.on('update', onIndex);
    this.offIndex = () => this.o.engine.index.off('update', onIndex);
    this.schedule();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.offIndex?.();
    for (const id of [...this.active.keys()]) this.detach(id);
  }

  /** Laufende Vermittlungen (Freigabe-ID → Status), für Tests und Anzeigen. */
  sessions(): Map<string, ShareSession | undefined> {
    return new Map([...this.active].map(([id, a]) => [id, a.session]));
  }

  private schedule() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reconcile(), 50);
  }

  /** Abgleichen: für jeden Eintrag eine Vermittlung starten, für entfernte (widerrufene) beenden, Titel nachziehen. */
  async reconcile() {
    if (this.stopped) return;
    await this.o.engine.ready;
    const want = new Map(this.o.canRelay() ? listShares(this.o.engine.index).filter(({ entry }) => this.o.engine.hasNote(entry.noteId)).map((s) => [s.shareId, s.entry]) : []);
    for (const id of [...this.active.keys()]) if (!want.has(id)) this.detach(id);
    for (const id of [...this.skip]) if (!want.has(id)) this.skip.delete(id);
    for (const [id, entry] of want) {
      const a = this.active.get(id);
      if (a) this.syncTitle(a);
      else if (!this.skip.has(id)) void this.attach(id, entry);
    }
  }

  private detach(shareId: string) {
    const a = this.active.get(shareId);
    if (!a) return;
    this.active.delete(shareId);
    a.cancelled = true;
    a.off.forEach((f) => f());
    a.session?.stop();
    a.open?.release();
  }

  private async attach(shareId: string, entry: ShareEntry) {
    const a: Active = { entry, off: [], cancelled: false };
    this.active.set(shareId, a);
    try {
      const open = await this.o.engine.openNote(entry.noteId);
      if (a.cancelled) return open.release();
      a.open = open;
      const session = new ShareSession({
        keys: await shareKeyRing(entry.key),
        transport: this.o.transport(shareId, entry),
        backoff: this.o.backoff,
        onSynced: () => this.exchange(a),
      });
      if (a.cancelled) {
        session.stop();
        return;
      }
      a.session = session;
      // Bereich → Freigabe: jede Änderung am Notiz-Dokument (von hier, von anderen Geräten oder von der Freigabe) weitergeben.
      const toShare = (update: Uint8Array, origin: unknown) => {
        // Vor dem ersten Abgleich übernimmt `exchange` den ganzen Stand.
        if (origin === RELAY_IN || !session.getStatus().synced) return;
        Y.applyUpdate(session.doc, update, RELAY_OUT);
      };
      open.doc.on('update', toShare);
      // Freigabe → Bereich: nur, was vom Server kam (nicht, was wir selbst hineingespiegelt haben).
      const toSpace = (update: Uint8Array, origin: unknown) => {
        if (origin !== ShareSession.REMOTE) return;
        Y.applyUpdate(open.doc, update, RELAY_IN);
      };
      session.doc.on('update', toSpace);
      a.off.push(() => open.doc.off('update', toShare));
      a.off.push(
        session.subscribe(() => {
          const s = session.getStatus().conn;
          // Widerrufen (z. B. von einem anderen Gerät, dessen Eintrag-Löschen noch unterwegs ist) oder weg: Eintrag aufräumen.
          if (s === 'revoked' || s === 'not-found') {
            removeShareEntry(this.o.engine.index, shareId);
            this.detach(shareId);
          } else if (s === 'denied' || s === 'bad-key') {
            this.skip.add(shareId);
            this.detach(shareId);
          }
        }),
      );
      session.start();
    } catch (err) {
      console.warn('Mitschrift Sync: Freigabe nicht vermittelt', err);
      this.skip.add(shareId);
      this.detach(shareId);
    }
  }

  /** Nach jedem (Wieder-)Verbinden: beide Seiten bekommen, was ihnen fehlt, und der Titel wird gesetzt. */
  private exchange(a: Active) {
    const { session, open } = a;
    if (!session || !open || a.cancelled) return;
    Y.applyUpdate(open.doc, Y.encodeStateAsUpdate(session.doc), RELAY_IN);
    Y.applyUpdate(session.doc, Y.encodeStateAsUpdate(open.doc), RELAY_OUT);
    this.syncTitle(a);
  }

  /** Der Titel steht in der Freigabe (nur vom Bereich aus gesetzt), damit Besucher ihn sehen. Er sorgt auch dafür, dass der Raum nie leer ist (Schlüsselprüfung). */
  private syncTitle(a: Active) {
    const session = a.session;
    if (!session || session.getStatus().conn !== 'online') return;
    const title = this.o.engine.getMeta(a.entry.noteId)?.title ?? '';
    const meta = session.doc.getMap(SHARE_META);
    // Nur bei Änderung setzen (jedes `set` erzeugt einen neuen Eintrag, auch mit gleichem Wert).
    if (meta.get('title') !== title) session.doc.transact(() => meta.set('title', title), RELAY_OUT);
  }
}
