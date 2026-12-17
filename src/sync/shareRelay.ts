/**
 * Vermittlung zwischen dem Vault des Besitzers und seinen Freigaben.
 *
 * Die Notiz bleibt in ihrem Vault. Das Gerät des Besitzers, auf dem der Vault offen ist (mit oder ohne Sync), spiegelt Yjs-Änderungen in
 * beide Richtungen zwischen dem Notiz-Dokument (`NoteSource`) und dem Dokument der Freigabe. Yjs-Updates sind idempotent: mehrere
 * vermittelnde Geräte (Vault mit Sync, mehrere Geräte des Besitzers) stören sich nicht.
 * Eine Notiz-Freigabe hat ein Raum-Dokument; ein Ordner hat ein Verzeichnis (`s`: Titel und `tree`) und je Notiz des Teilbaums ein Dokument,
 * auch für später angelegte Unterseiten. Ist gerade kein Gerät online, sehen andere den letzten Stand; ihre Änderungen warten im Raum.
 */
import * as Y from 'yjs';
import type { OpenNote } from './engine';
import type { NoteSource } from './noteSource';
import { subtreeIds } from './noteSource';
import { SHARE_META, SHARE_DOC_KEY, SHARE_TREE, ShareSession, entryKind, entryVersion, shareKeyRing, shareNoteKey, type ShareEntry, type ShareTransport, type TreeEntry } from './share';
import type { ShareRegistry } from './shareRegistry';

const RELAY_OUT = Symbol('relay-to-share');
const RELAY_IN = Symbol('relay-to-vault');

export interface RelayOptions {
  source: NoteSource;
  registry: ShareRegistry;
  transport: (shareId: string, entry: ShareEntry) => ShareTransport;
  /** Nur mit Anmeldung (und entsperrten Schlüsseln) vermitteln. */
  canRelay: () => boolean;
  backoff?: number[];
  /** Der Titel der Wurzel-Notiz hat sich geändert (für die verschlüsselte Titelliste der Eingeladenen). */
  onTitle?: (shareId: string, entry: ShareEntry, title: string) => void;
}

interface Unit {
  open: OpenNote;
  off: (() => void)[];
}

interface Active {
  entry: ShareEntry;
  session?: ShareSession;
  units: Map<string, Unit>;
  /** Notizen, die gerade geöffnet werden (verhindert doppeltes Öffnen). */
  opening: Set<string>;
  off: (() => void)[];
  cancelled: boolean;
}

const sameEntry = (a: ShareEntry, b: ShareEntry) =>
  a.key === b.key && a.writeSecret === b.writeSecret && entryVersion(a) === entryVersion(b) && a.noteId === b.noteId && entryKind(a) === entryKind(b);

export class ShareRelay {
  private active = new Map<string, Active>();
  /** Freigaben, die der Server uns verweigert: nicht noch einmal versuchen, bis sich der Eintrag ändert. */
  private skip = new Map<string, ShareEntry>();
  private stopped = false;
  private timer?: ReturnType<typeof setTimeout>;
  private offs: (() => void)[] = [];
  private lastTitle = new Map<string, string>();

  constructor(private o: RelayOptions) {}

  start() {
    this.stopped = false;
    const onChange = () => this.schedule();
    this.offs = [this.o.registry.observe(onChange), this.o.source.subscribe(onChange)];
    this.schedule();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.offs.forEach((f) => f());
    this.offs = [];
    for (const id of [...this.active.keys()]) this.detach(id);
  }

  /** Laufende Vermittlungen (Freigabe-ID → Sitzung), für Tests und Anzeigen. */
  sessions(): Map<string, ShareSession | undefined> {
    return new Map([...this.active].map(([id, a]) => [id, a.session]));
  }

  private schedule() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reconcile(), 50);
  }

  /** Abgleichen: für jeden Eintrag eine Vermittlung starten, für entfernte beenden, Titel und Ordner-Verzeichnis nachziehen. */
  async reconcile() {
    if (this.stopped) return;
    await this.o.source.ready;
    const want = new Map(this.o.canRelay() ? this.o.registry.list().filter(({ entry }) => this.o.source.hasNote(entry.noteId)).map((s) => [s.shareId, s.entry]) : []);
    for (const id of [...this.active.keys()]) {
      const a = this.active.get(id)!;
      const w = want.get(id);
      if (!w || !sameEntry(a.entry, w)) this.detach(id);
    }
    for (const [id, e] of [...this.skip]) {
      const w = want.get(id);
      if (!w || !sameEntry(e, w)) this.skip.delete(id);
    }
    for (const [id, entry] of want) {
      const a = this.active.get(id);
      if (a) void this.sync(a, id);
      else if (!this.skip.has(id)) void this.attach(id, entry);
    }
  }

  private detach(shareId: string) {
    const a = this.active.get(shareId);
    if (!a) return;
    this.active.delete(shareId);
    a.cancelled = true;
    a.off.forEach((f) => f());
    for (const u of a.units.values()) {
      u.off.forEach((f) => f());
      u.open.release();
    }
    a.units.clear();
    a.session?.stop();
  }

  private async attach(shareId: string, entry: ShareEntry) {
    const a: Active = { entry, units: new Map(), opening: new Set(), off: [], cancelled: false };
    this.active.set(shareId, a);
    try {
      const session = new ShareSession({
        keys: await shareKeyRing(entry.key),
        transport: this.o.transport(shareId, entry),
        backoff: this.o.backoff,
        multi: entryKind(entry) === 'folder',
        onSynced: () => void this.sync(a, shareId, true),
      });
      if (a.cancelled) {
        session.stop();
        return;
      }
      a.session = session;
      a.off.push(
        session.subscribe(() => {
          const s = session.getStatus().conn;
          // Beendet (z. B. von einem anderen Gerät des Besitzers): Eintrag aufräumen.
          if (s === 'revoked' || s === 'not-found') {
            this.o.registry.remove(shareId);
            this.detach(shareId);
          } else if (s === 'denied' || s === 'bad-key' || s === 'invite-only') {
            this.skip.set(shareId, entry);
            this.detach(shareId);
          }
        }),
      );
      session.start();
    } catch (err) {
      console.warn('Mitschrift Teilen: Freigabe nicht vermittelt', err);
      this.skip.set(shareId, entry);
      this.detach(shareId);
    }
  }

  /**
   * Nach jedem (Wieder-)Verbinden (`full`) und bei Änderungen am Vault: Titel setzen, bei Ordnern das Verzeichnis nachführen und
   * neue Notizen des Teilbaums anbinden.
   */
  private async sync(a: Active, shareId: string, full = false) {
    const session = a.session;
    if (!session || a.cancelled || !session.getStatus().synced) return;
    this.syncTitle(a, shareId);
    if (entryKind(a.entry) === 'note') {
      await this.link(a, a.entry.noteId, SHARE_DOC_KEY, full);
      return;
    }
    const ids = subtreeIds(this.o.source, a.entry.noteId);
    this.syncTree(a, ids);
    for (const id of [...a.units.keys()]) {
      if (!ids.includes(id)) {
        const u = a.units.get(id)!;
        u.off.forEach((f) => f());
        u.open.release();
        a.units.delete(id);
      }
    }
    for (const id of ids) await this.link(a, id, shareNoteKey(id), full);
  }

  /** Verzeichnis des Ordners im Raum-Dokument `s` an den Teilbaum angleichen. */
  private syncTree(a: Active, ids: string[]) {
    const session = a.session!;
    const tree = session.doc.getMap<TreeEntry>(SHARE_TREE);
    session.doc.transact(() => {
      for (const id of ids) {
        const m = this.o.source.getMeta(id);
        if (!m) continue;
        const want: TreeEntry = { title: m.title, parentId: id === a.entry.noteId ? null : m.parentId };
        const have = tree.get(id);
        if (!have || have.title !== want.title || have.parentId !== want.parentId) tree.set(id, want);
      }
      for (const id of [...tree.keys()]) if (!ids.includes(id)) tree.delete(id);
    }, RELAY_OUT);
  }

  /** Eine Notiz mit ihrem Raum-Dokument verbinden (einmal) und – nach dem Verbinden – beide Seiten abgleichen. */
  private async link(a: Active, noteId: string, docKey: string, full: boolean) {
    const session = a.session;
    if (!session || a.cancelled) return;
    const existing = a.units.get(noteId);
    if (existing) {
      if (full) await this.exchange(session, existing, noteId, docKey);
      return;
    }
    if (a.opening.has(noteId) || !this.o.source.hasNote(noteId)) return;
    a.opening.add(noteId);
    try {
      const open = await this.o.source.openNote(noteId);
      if (a.cancelled || a.units.has(noteId)) return open.release();
      const shareDoc = session.getDoc(docKey);
      // Vault → Freigabe: jede Änderung am Notiz-Dokument (von hier, von anderen Geräten oder von der Freigabe) weitergeben.
      const toShare = (update: Uint8Array, origin: unknown) => {
        // Vor dem ersten Abgleich übernimmt `exchange` den ganzen Stand.
        if (origin === RELAY_IN || !session.getStatus().synced) return;
        Y.applyUpdate(shareDoc, update, RELAY_OUT);
      };
      open.doc.on('update', toShare);
      // Freigabe → Vault: nur, was vom Server kam (nicht, was wir selbst hineingespiegelt haben).
      const toVault = (update: Uint8Array, origin: unknown) => {
        if (origin !== ShareSession.REMOTE) return;
        Y.applyUpdate(open.doc, update, RELAY_IN);
      };
      shareDoc.on('update', toVault);
      const unit: Unit = { open, off: [() => open.doc.off('update', toShare), () => shareDoc.off('update', toVault)] };
      a.units.set(noteId, unit);
      await this.exchange(session, unit, noteId, docKey);
    } catch (err) {
      console.warn('Mitschrift Teilen: Notiz nicht angebunden', err);
    } finally {
      a.opening.delete(noteId);
    }
  }

  private async exchange(session: ShareSession, unit: Unit, noteId: string, docKey: string) {
    const shareDoc = session.getDoc(docKey);
    Y.applyUpdate(unit.open.doc, Y.encodeStateAsUpdate(shareDoc), RELAY_IN);
    // Vaults ohne Sync: Inhalt aus dem Speicher als Unterschied einarbeiten (erst nach dem Raum-Stand, damit nichts doppelt entsteht).
    await this.o.source.alignContent?.(noteId);
    Y.applyUpdate(shareDoc, Y.encodeStateAsUpdate(unit.open.doc), RELAY_OUT);
  }

  /** Der Titel steht in der Freigabe (nur vom Vault aus gesetzt), damit Besucher ihn sehen. Er sorgt auch dafür, dass der Raum nie leer ist (Schlüsselprüfung). */
  private syncTitle(a: Active, shareId: string) {
    const session = a.session;
    if (!session || session.getStatus().conn !== 'online') return;
    const title = this.o.source.getMeta(a.entry.noteId)?.title ?? '';
    const meta = session.doc.getMap(SHARE_META);
    // Nur bei Änderung setzen (jedes `set` erzeugt einen neuen Eintrag, auch mit gleichem Wert).
    if (meta.get('title') !== title) session.doc.transact(() => meta.set('title', title), RELAY_OUT);
    if (this.lastTitle.get(shareId) !== title) {
      this.lastTitle.set(shareId, title);
      this.o.onTitle?.(shareId, a.entry, title);
    }
  }
}
