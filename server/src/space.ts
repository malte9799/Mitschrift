import { DurableObject } from 'cloudflare:workers';
import { EntitlementCache, spaceEntitled } from './billing/entitlement';
import { compactDoc, handleClientMessage, kickUser, setSocketRole, listUpdates, MAX_MESSAGE_CHARS, PAUSED_MESSAGE, roleCanWrite, type SpaceRole } from './protocol';
import { d1Db } from './spaces';
import { SpaceStore } from './store';

/** Ein Durable Object je Bereich: Änderungs-Log (SQLite) + WebSocket-Relay. Sieht nur verschlüsselte Bytes. */
import type { Env } from './env';

const ROLES = new Set(['owner', 'editor', 'viewer']);

export class SpaceDO extends DurableObject<Env> {
  private store: SpaceStore;
  /** Abo des Besitzers, höchstens einmal je Minute aus D1 (geht beim Ruhen des Objekts verloren, dann wird neu gefragt). */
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
    // Erreichbar nur über den Worker, der Anmeldung und Mitgliedschaft prüft und die Rolle in `x-space-role` setzt
    // (eingehende Header des Clients überschreibt er). Ohne gültige Rolle gibt es hier nichts.
    const role = req.headers.get('x-space-role') ?? '';
    if (!ROLES.has(role)) return new Response('Kein Zugriff', { status: 403 });
    const spaceId = req.headers.get('x-space-id') ?? '';
    if (url.pathname.endsWith('/ws')) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ role, userId: req.headers.get('x-space-user') ?? '', spaceId });
      // Pausiert? Das Gerät erfährt es gleich beim Verbinden (die Änderungen bleiben dort in der Warteschlange).
      if (spaceId && !(await this.entitled.get(spaceId))) pair[1].send(JSON.stringify({ t: 'notice', kind: 'paused' }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname.endsWith('/updates') && req.method === 'GET') {
      return Response.json(listUpdates(this.store, Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('limit')) || 0));
    }
    if (url.pathname.endsWith('/compact') && req.method === 'POST') {
      if (!roleCanWrite(role as SpaceRole)) return new Response('Nur Lesezugriff', { status: 403 });
      if (spaceId && !(await this.entitled.get(spaceId))) return Response.json({ error: PAUSED_MESSAGE, code: 'paused' }, { status: 402 });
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

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== 'string') return;
    const att = ws.deserializeAttachment() as { role?: SpaceRole; spaceId?: string } | null;
    const role = att?.role ?? 'viewer';
    const paused = att?.spaceId ? !(await this.entitled.get(att.spaceId)) : false;
    const res = handleClientMessage(this.store, message, role, paused);
    if (res.reply) ws.send(res.reply);
    if (res.broadcast) {
      for (const other of this.ctx.getWebSockets()) if (other !== ws) other.send(res.broadcast);
    }
  }

  /** Schließt alle Verbindungen eines entfernten Mitglieds. Nur der Worker ruft das auf. */
  kick(userId: string): number {
    return kickUser(this.ctx.getWebSockets(), userId);
  }

  /** Neue Rolle eines Mitglieds für dessen offene Verbindungen. Nur der Worker ruft das auf. */
  setRole(userId: string, role: SpaceRole): number {
    return setSocketRole(this.ctx.getWebSockets(), userId, role);
  }

  /** Belegter Platz dieses Bereichs (Bytes der verschlüsselten Zeilen). Nur der Worker ruft das auf. */
  usage(): { bytes: number; rows: number } {
    return this.store.usage();
  }

  /** Eine Benachrichtigung an alle verbundenen Geräte (z. B. „Mitglieder geändert“). Nur der Worker ruft das auf. */
  notify(kind: string) {
    const msg = JSON.stringify({ t: 'notice', kind });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        /* schon zu */
      }
    }
  }

  /** Alle Daten dieses Bereichs löschen (Konto oder Bereich wird gelöscht). Nur der Worker ruft das auf. */
  async wipe() {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4403, 'Bereich gelöscht');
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
