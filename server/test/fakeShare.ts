import { listUpdates } from '../src/protocol';
import { handleShareMessage, type ShareRole } from '../src/shareProtocol';
import { SpaceStore } from '../src/store';
import { memorySql } from './nodeSql';
import type { ConnectionHandlers, Connection } from '../../src/sync/transport';
import { HttpStatusError } from '../../src/sync/transport';
import type { ShareTransport } from '../../src/sync/share';

/** Freigabe-Raum im Speicher (echte Store- und Nachrichten-Regeln von `shares.ts`), mit Zugangsprüfung wie der Worker. */
export class FakeShareServer {
  store = new SpaceStore(memorySql());
  /** Schreib-Geheimnis eines Bearbeiten-Links (der Server kennt nur dessen Hash, hier genügt der Vergleich). */
  constructor(
    public writeSecret: string | null = null,
    /** Wie `shareRoleFor` auf dem Server: nur Eingeladene, Lese-Link oder Bearbeiten-Link. */
    public access: 'invited' | 'link_read' | 'link_edit' = writeSecret ? 'link_edit' : 'link_read',
    /** Ordner-Raum: mehrere Dokumente. */
    public multi = false,
  ) {}
  /** Eingeladene Personen mit ihrer Rolle (Name = beliebige Kennung). */
  members = new Map<string, ShareRole>();
  keyVersion = 1;
  revoked = false;
  paused = false;
  /** Rolle, die Mitglieder-Geräte (Vermittler) bekommen. */
  private sockets = new Set<{ h: ConnectionHandlers; role: ShareRole; net: { online: boolean } }>();
  /** Alle gesendeten rohen Nachrichten an den Server (für Prüfungen). */
  log: { role: ShareRole; msg: string }[] = [];

  /** `writeSecret`: wie im Link; `relay`: Gerät eines Mitglieds mit Schreibrecht. */
  client(o: { writeSecret?: string; relay?: boolean; member?: string; keyVersion?: number } = {}): ShareTransport & { net: { online: boolean } } {
    const net = { online: true };
    const server = this;
    let role: ShareRole | null = null;
    const access = (): ShareRole => {
      if (server.revoked) throw new HttpStatusError(410);
      if (o.relay) return 'editor';
      if (o.member !== undefined) {
        const r = server.members.get(o.member);
        if (!r) throw new HttpStatusError(403);
        return r;
      }
      if (server.access === 'invited') throw new HttpStatusError(403, 'invite_only');
      if ((o.keyVersion ?? 1) !== server.keyVersion) throw new HttpStatusError(410);
      if (!o.writeSecret) return 'viewer';
      if (server.access === 'link_edit' && server.writeSecret && o.writeSecret === server.writeSecret) return 'editor';
      throw new HttpStatusError(403);
    };
    return {
      net,
      role: () => role,
      kind: () => (server.multi ? 'folder' : 'note'),
      async fetchUpdates(since, limit) {
        if (!net.online) throw new Error('offline');
        if (server.revoked) throw new HttpStatusError(410);
        return listUpdates(server.store, since, limit);
      },
      async compact() {
        throw new Error('nicht vorgesehen');
      },
      connect(h: ConnectionHandlers): Connection {
        const sock = { h, role: 'viewer' as ShareRole, net };
        if (!net.online) {
          setTimeout(() => h.onClose(), 0);
          return { send() {}, close() {} };
        }
        setTimeout(() => {
          if (!net.online) return;
          try {
            role = sock.role = access();
          } catch (e) {
            if (e instanceof HttpStatusError) return h.onDenied(e.status, e.code);
            throw e;
          }
          server.sockets.add(sock);
          h.onOpen();
          if (server.paused) h.onMessage(JSON.stringify({ t: 'notice', kind: 'paused' }));
        }, 0);
        return {
          send(text) {
            if (!net.online || server.revoked) return;
            server.log.push({ role: sock.role, msg: text });
            const res = handleShareMessage(server.store, text, sock.role, server.paused && sock.role === 'editor', undefined, server.multi);
            if (res.reply) setTimeout(() => net.online && h.onMessage(res.reply!), 0);
            if (res.broadcast) for (const o of server.sockets) if (o !== sock && o.net.online) setTimeout(() => o.net.online && o.h.onMessage(res.broadcast!), 0);
          },
          close() {
            server.sockets.delete(sock);
            setTimeout(() => h.onClose(), 0);
          },
        };
      },
    };
  }

  setOnline(net: { online: boolean }, online: boolean) {
    net.online = online;
    if (!online) {
      for (const s of [...this.sockets]) {
        if (s.net === net) {
          this.sockets.delete(s);
          setTimeout(() => s.h.onClose(), 0);
        }
      }
    }
  }

  /** Widerruf: alle Verbindungen zu, neue Zugriffe 410, Inhalt weg. */
  revoke() {
    this.revoked = true;
    for (const s of [...this.sockets]) {
      this.sockets.delete(s);
      setTimeout(() => s.h.onClose(), 0);
    }
  }

  /** Schlüssel-Rotation: neuer Raum (alles weg), alle Verbindungen zu, neue Version. */
  rotate(newWriteSecret: string | null) {
    this.keyVersion++;
    this.writeSecret = newWriteSecret;
    this.store = new SpaceStore(memorySql());
    for (const s of [...this.sockets]) {
      this.sockets.delete(s);
      setTimeout(() => s.h.onClose(), 0);
    }
  }

  /** Anzahl Update-Zeilen im Raum. */
  rows() {
    return this.store.usage().rows;
  }
}
