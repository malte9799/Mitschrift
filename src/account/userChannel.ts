import { isTauri } from '@/platform';
import { apiBase } from '@/sync/transport';
import { api } from './client';

/** Hinweis vom Nutzer-Kanal: Es gibt etwas Neues bei den Freigaben (ohne Geheimnisse; die Einzelheiten holt das Gerät per API). */
export interface UserNotice {
  t: 'unlock';
  op: 'request' | 'joined' | 'resolved';
  id: string;
}

/**
 * Verbindet dieses Gerät mit dem Kanal seines Kontos (WebSocket, Anmeldung per Einmal-Ticket) und verbindet sich bei Abbruch
 * mit wachsendem Abstand neu. Gibt eine Funktion zum Beenden zurück. `onOpen` kommt nach jedem (Wieder-)Verbinden: einmal nachfragen,
 * was in der Zwischenzeit passiert ist.
 */
export function connectUserChannel(onNotice: (n: UserNotice) => void, onOpen?: () => void): () => void {
  let stopped = false;
  let ws: WebSocket | null = null;
  let timer: number | undefined;
  let delay = 1000;

  const connect = async () => {
    if (stopped) return;
    try {
      const { ticket } = await api<{ ticket: string }>('POST', '/api/user/ticket');
      if (stopped) return;
      const sock = new WebSocket(`${apiBase(isTauri).ws}/api/user/ws?ticket=${encodeURIComponent(ticket)}`);
      ws = sock;
      sock.onopen = () => {
        delay = 1000;
        onOpen?.();
      };
      sock.onmessage = (e) => {
        try {
          const m = JSON.parse(String(e.data)) as UserNotice;
          if (m.t === 'unlock') onNotice(m);
        } catch {
          /* kein Hinweis */
        }
      };
      sock.onclose = (e) => {
        ws = null;
        if (!stopped && e.code !== 4403) retry();
      };
      sock.onerror = () => sock.close();
    } catch {
      retry();
    }
  };
  const retry = () => {
    if (stopped) return;
    timer = window.setTimeout(() => void connect(), delay);
    delay = Math.min(delay * 2, 30000);
  };
  void connect();

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    ws?.close();
  };
}
