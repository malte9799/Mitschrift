import { DurableObject } from 'cloudflare:workers';
import { EntitlementCache, entitlement } from './billing/entitlement';
import { kickUser, listUpdates, setSocketRole } from './protocol';
import { handleShareMessage, type ShareRole } from './shares';
import { d1Db } from './spaces';
import { SpaceStore } from './store';
import type { Env } from './env';

/**
 * Ein Durable Object je Link-Freigabe: genau ein verschlüsseltes Notiz-Dokument (Änderungs-Log + Live-Relay).
 * Erreichbar nur über den Worker, der Freigabe, Widerruf und Ticket prüft und Rolle (`x-share-role`), Besitzer (`x-owner-id`) und Art (`x-share-kind`) setzt.
 * Jede Verbindung merkt sich Rolle, Konto (leer bei Link-Besuchern) und ob es der Besitzer ist. Ändert sich der Zugriff, ruft der Worker `kick`
 * (Person entfernt), `setRole` (Rolle geändert) oder `kickGuests` / `kickOthers` (Zugriffsart geändert, Schlüssel nicht mehr sicher) auf; Widerruf und
 * Schlüssel-Rotation schließen alle Verbindungen (`wipe`).
 */
export class ShareDO extends DurableObject<Env> {
  private store: SpaceStore;
  /** Abo des Besitzers: pausiert → nur noch lesen. */
  private entitled: EntitlementCache;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SpaceStore({
      exec: (q, ...p) => ctx.storage.sql.exec(q, ...p).toArray() as Record<string, unknown>[],
      transaction: (fn) => ctx.storage.transactionSync(fn),
    });
    this.entitled = new EntitlementCache((ownerId) => entitlement(d1Db(env.DB), ownerId), Number(env.BILLING_CACHE_MS) || 60_000);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const role = req.headers.get('x-share-role') as ShareRole | null;
    if (role !== 'viewer' && role !== 'editor') return new Response('Kein Zugriff', { status: 403 });
    const ownerId = req.headers.get('x-owner-id') ?? '';
    const multi = req.headers.get('x-share-kind') === 'folder';
    const userId = req.headers.get('x-share-user') ?? '';
    const isOwner = req.headers.get('x-share-owner') === '1';
    if (url.pathname.endsWith('/ws')) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ role, ownerId, multi, userId, isOwner });
      if (ownerId && !(await this.entitled.get(ownerId))) pair[1].send(JSON.stringify({ t: 'notice', kind: 'paused' }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname.endsWith('/updates') && req.method === 'GET') {
      return Response.json(listUpdates(this.store, Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('limit')) || 0));
    }
    return new Response('Nicht gefunden', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string') return;
    const att = ws.deserializeAttachment() as { role?: ShareRole; ownerId?: string; multi?: boolean } | null;
    const role = att?.role ?? 'viewer';
    const paused = role === 'editor' && att?.ownerId ? !(await this.entitled.get(att.ownerId)) : false;
    const res = handleShareMessage(this.store, message, role, paused, undefined, !!att?.multi);
    if (res.reply) ws.send(res.reply);
    if (res.broadcast) for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(res.broadcast);
  }

  /** Alle Verbindungen einer Person schließen (aus der Freigabe entfernt). Nur der Worker ruft das auf. */
  kick(userId: string): number {
    return kickUser(this.ctx.getWebSockets(), userId);
  }

  /** Neue Rolle für die offenen Verbindungen einer Person. Nur der Worker ruft das auf. */
  setRole(userId: string, role: ShareRole): number {
    return setSocketRole(this.ctx.getWebSockets(), userId, role);
  }

  /** Verbindungen von Link-Besuchern (ohne Konto) schließen: der Link-Zugriff wurde geändert. Nur der Worker ruft das auf. */
  kickGuests(): number {
    return this.closeWhere((a) => !a?.userId);
  }

  /** Alle Verbindungen außer denen des Besitzers schließen: der Schlüssel ist nicht mehr sicher, bis er erneuert wurde. Nur der Worker ruft das auf. */
  kickOthers(): number {
    return this.closeWhere((a) => !a?.isOwner);
  }

  private closeWhere(pick: (att: { userId?: string; isOwner?: boolean } | null) => boolean): number {
    let n = 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (!pick(ws.deserializeAttachment() as { userId?: string; isOwner?: boolean } | null)) continue;
      try {
        ws.close(4403, 'Zugriff geändert');
      } catch {
        /* schon zu */
      }
      n++;
    }
    return n;
  }

  /** Widerruf, Rotation oder Löschen: Verbindungen schließen (4410) und alles Gespeicherte entfernen. Nur der Worker ruft das auf. */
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

