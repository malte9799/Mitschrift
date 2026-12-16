import { compactDoc, handleClientMessage, listUpdates } from '../src/protocol';
import { SpaceStore } from '../src/store';
import { memorySql } from './nodeSql';
import type { Connection, ConnectionHandlers, Transport } from '../../src/sync/transport';

/** Server im Speicher (echte Store-/Protokoll-Logik) mit Verbindungen, die sich ein- und ausschalten lassen. */
export class FakeServer {
  store = new SpaceStore(memorySql());
  private sockets = new Set<{ h: ConnectionHandlers; net: Net }>();
  /** Alle `since`-Werte, mit denen Clients nachgefragt haben. */
  sinceLog: number[] = [];

  client(): Net & { transport: Transport } {
    const net: Net = { online: true };
    const server = this;
    const transport: Transport = {
      async fetchUpdates(since, limit) {
        if (!net.online) throw new Error('offline');
        server.sinceLog.push(since);
        return listUpdates(server.store, since, limit);
      },
      async compact(docId, upToSeq, data) {
        if (!net.online) throw new Error('offline');
        compactDoc(server.store, { docId, upToSeq, data });
      },
      connect(h): Connection {
        const sock = { h, net };
        if (!net.online) {
          setTimeout(() => h.onClose(), 0);
          return { send() {}, close() {} };
        }
        server.sockets.add(sock);
        setTimeout(() => net.online && h.onOpen(), 0);
        return {
          send(text) {
            if (!net.online) return;
            const res = handleClientMessage(server.store, text);
            if (res.reply) setTimeout(() => net.online && h.onMessage(res.reply!), 0);
            if (res.broadcast) {
              for (const o of server.sockets) if (o !== sock && o.net.online) setTimeout(() => o.net.online && o.h.onMessage(res.broadcast!), 0);
            }
          },
          close() {
            server.sockets.delete(sock);
            setTimeout(() => h.onClose(), 0);
          },
        };
      },
    };
    return Object.assign(net, { transport });
  }

  /** Trennt den Client (alle seine Verbindungen) und lässt neue Versuche scheitern. */
  setOnline(net: Net, online: boolean) {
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
}

export interface Net {
  online: boolean;
}
