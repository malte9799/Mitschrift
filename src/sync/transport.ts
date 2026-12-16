/** Verbindung zum Server – austauschbar, damit die Engine ohne Netzwerk getestet werden kann. Nachrichten sind JSON-Text. */

export interface WireUpdate {
  seq: number;
  docId: string;
  /** Base64 */
  data: string;
}

export interface Connection {
  send(text: string): void;
  close(): void;
}

export interface ConnectionHandlers {
  onOpen(): void;
  onMessage(text: string): void;
  onClose(): void;
}

export interface Transport {
  fetchUpdates(since: number, limit: number): Promise<{ updates: WireUpdate[]; more: boolean }>;
  compact(docId: string, upToSeq: number, dataB64: string): Promise<void>;
  connect(handlers: ConnectionHandlers): Connection;
}

/** Basis-URL der API: im Browser dieselbe Domain, in der App die feste Adresse. */
export function apiBase(isApp: boolean, loc: { protocol: string; host: string } = location): { http: string; ws: string } {
  if (isApp) return { http: 'https://notes.maltee.dev', ws: 'wss://notes.maltee.dev' };
  return { http: '', ws: `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}` };
}

export function httpTransport(spaceId: string, base: { http: string; ws: string }): Transport {
  const root = `/api/spaces/${encodeURIComponent(spaceId)}`;
  return {
    async fetchUpdates(since, limit) {
      const res = await fetch(`${base.http}${root}/updates?since=${since}&limit=${limit}`);
      if (!res.ok) throw new Error(`Server: ${res.status}`);
      return res.json();
    },
    async compact(docId, upToSeq, data) {
      const res = await fetch(`${base.http}${root}/compact`, { method: 'POST', body: JSON.stringify({ docId, upToSeq, data }) });
      if (!res.ok) throw new Error(`Server: ${res.status}`);
    },
    connect(h) {
      const ws = new WebSocket(`${base.ws}${root}/ws`);
      ws.onopen = () => h.onOpen();
      ws.onmessage = (e) => typeof e.data === 'string' && h.onMessage(e.data);
      ws.onclose = () => h.onClose();
      ws.onerror = () => ws.close();
      return { send: (t) => ws.readyState === WebSocket.OPEN && ws.send(t), close: () => ws.close() };
    },
  };
}
