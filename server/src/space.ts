import { DurableObject } from 'cloudflare:workers';
import { compactDoc, handleClientMessage, listUpdates, MAX_MESSAGE_CHARS } from './protocol';
import { SpaceStore } from './store';

/** Ein Durable Object je Bereich: Änderungs-Log (SQLite) + WebSocket-Relay. Sieht nur verschlüsselte Bytes. */
type Env = Cloudflare.Env;

export class SpaceDO extends DurableObject {
  private store: SpaceStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SpaceStore({
      exec: (q, ...p) => ctx.storage.sql.exec(q, ...p).toArray() as Record<string, unknown>[],
      transaction: (fn) => ctx.storage.transactionSync(fn),
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // TODO Auth: Hier Mitgliedschaft/Token des Bereichs prüfen (bisher schützt nur die zufällige Bereichs-ID).
    if (url.pathname.endsWith('/ws')) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname.endsWith('/updates') && req.method === 'GET') {
      return Response.json(listUpdates(this.store, Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('limit')) || 0));
    }
    if (url.pathname.endsWith('/compact') && req.method === 'POST') {
      try {
        const text = await req.text();
        if (text.length > MAX_MESSAGE_CHARS) return new Response('Zu groß', { status: 413 });
        return Response.json(compactDoc(this.store, JSON.parse(text)));
      } catch (e) {
        return new Response(e instanceof Error ? e.message : 'Fehler', { status: 400 });
      }
    }
    return new Response('Nicht gefunden', { status: 404 });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string') return;
    const res = handleClientMessage(this.store, message);
    if (res.reply) ws.send(res.reply);
    if (res.broadcast) {
      for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(res.broadcast);
    }
  }

  webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code);
    } catch {
      /* schon zu */
    }
  }
}
