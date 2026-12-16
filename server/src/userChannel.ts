import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';

/**
 * Ein Durable Object je Nutzer (EU, wie `SpaceDO`): Alle Geräte des Kontos hängen mit einem WebSocket (Hibernation) daran und
 * erfahren sofort von Freigabe-Anfragen. Es speichert nichts und sendet nur kurze Hinweise ohne Geheimnisse (`{t:'unlock', op, id}`).
 * Erreichbar nur über den Worker, der Ticket und Konto prüft.
 */
export class UserDO extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('x-user-channel') !== '1') return new Response('Kein Zugriff', { status: 403 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket erwartet', { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Hinweis an alle verbundenen Geräte. Nur der Worker ruft das auf. */
  notify(msg: { t: 'unlock'; op: 'request' | 'joined' | 'resolved'; id: string }) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        /* schon zu */
      }
    }
  }

  /** Alle Verbindungen schließen (Konto gelöscht). */
  closeAll() {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4403, 'Konto gelöscht');
      } catch {
        /* schon zu */
      }
    }
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message === 'ping') ws.send('pong');
  }

  webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code);
    } catch {
      /* schon zu */
    }
  }
}
