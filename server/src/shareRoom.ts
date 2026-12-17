import { DurableObject } from 'cloudflare:workers';
import { EntitlementCache, spaceEntitled } from './billing/entitlement';
import { listUpdates } from './protocol';
import { handleShareMessage, type ShareRole } from './shares';
import { d1Db } from './spaces';
import { SpaceStore } from './store';
import type { Env } from './env';

/**
 * Ein Durable Object je Link-Freigabe: genau ein verschlüsseltes Notiz-Dokument (Änderungs-Log + Live-Relay).
 * Erreichbar nur über den Worker, der Freigabe, Widerruf und Ticket prüft und Rolle (`x-share-role`) und Bereich (`x-space-id`) setzt.
 * Die Rolle gilt für die Dauer der Verbindung; Widerruf schließt alle Verbindungen (`wipe`).
 */
export class ShareDO extends DurableObject<Env> {
  private store: SpaceStore;
  /** Abo des Bereichs-Besitzers (wie beim Bereich): pausiert → nur noch lesen. */
  private entitled: EntitlementCache;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SpaceStore({
      exec: (q, ...p) => ctx.storage.sql.exec(q, ...p).toArray() as Record<string, unknown>[],
      transaction: (fn) => ctx.storage.transactionSync(fn),
    });
    this.entitled = new EntitlementCache((spaceId) => spaceEntitled(d1Db(env.DB), spaceId), Number(env.BILLING_CACHE_MS) || 60_000);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const role = req.headers.get('x-share-role') as ShareRole | null;
    if (role !== 'viewer' && role !== 'editor') return new Response('Kein Zugriff', { status: 403 });
    const spaceId = req.headers.get('x-space-id') ?? '';
    if (url.pathname.endsWith('/ws')) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ role, spaceId });
      if (spaceId && !(await this.entitled.get(spaceId))) pair[1].send(JSON.stringify({ t: 'notice', kind: 'paused' }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname.endsWith('/updates') && req.method === 'GET') {
      return Response.json(listUpdates(this.store, Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('limit')) || 0));
    }
    return new Response('Nicht gefunden', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string') return;
    const att = ws.deserializeAttachment() as { role?: ShareRole; spaceId?: string } | null;
    const role = att?.role ?? 'viewer';
    const paused = role === 'editor' && att?.spaceId ? !(await this.entitled.get(att.spaceId)) : false;
    const res = handleShareMessage(this.store, message, role, paused);
    if (res.reply) ws.send(res.reply);
    if (res.broadcast) for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(res.broadcast);
  }

  /** Widerruf oder Löschen des Bereichs: Verbindungen schließen (4410) und alles Gespeicherte entfernen. Nur der Worker ruft das auf. */
  async wipe() {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4410, 'Freigabe widerrufen');
      } catch {
        /* schon zu */
      }
    }
    await this.ctx.storage.deleteAll();
  }

  webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code);
    } catch {
      /* schon zu */
    }
  }
}

