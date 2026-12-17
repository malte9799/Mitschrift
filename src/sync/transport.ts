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
  /** Server verweigert den Zugang (401 nicht angemeldet, 403 kein Mitglied, 410 Bereich gelöscht) – nicht endlos wiederholen. */
  onDenied(status: number, code?: string): void;
}

export interface Transport {
  fetchUpdates(since: number, limit: number): Promise<{ updates: WireUpdate[]; more: boolean }>;
  compact(docId: string, upToSeq: number, dataB64: string): Promise<void>;
  connect(handlers: ConnectionHandlers): Connection;
}

/** HTTP-Fehler des Servers (Status bleibt für 401/403-Behandlung erhalten). */
export class HttpStatusError extends Error {
  constructor(
    public status: number,
    /** Maschinenlesbarer Grund des Servers (z. B. `invite_only`). */
    public code?: string,
  ) {
    super(`Server: ${status}`);
  }
}

/** 401 nicht angemeldet · 403 kein Mitglied · 410 der Bereich wurde gelöscht (der Vault ist nicht mehr synchronisiert). */
export const isDenied = (e: unknown): e is HttpStatusError => e instanceof HttpStatusError && (e.status === 401 || e.status === 403 || e.status === 410);

/** Adresse der Produktion – so erreicht die App den Server, und so sehen Links aus, die sie teilt (nie `tauri://`). */
export const PROD_ORIGIN = 'https://notes.maltee.dev';

/** Ursprung für Links, die man weitergibt (Einladung, Freigabe, Kopplung): in der App immer die Produktion, nie `tauri://`. */
export const linkOrigin = (isApp: boolean, loc: { origin: string } = location) => (isApp ? PROD_ORIGIN : loc.origin);

/**
 * Basis-URL der API: im Browser dieselbe Domain, in der App die feste Adresse. Entwicklungs-Builds der App reden nie mit der Produktion,
 * sondern mit dem lokalen Worker (`VITE_SYNC_API`, Vorgabe `http://localhost:8787`), damit beim Testen keine echten Konten entstehen.
 */
export function apiBase(
  isApp: boolean,
  loc: { protocol: string; host: string } = location,
  env: { DEV?: boolean; VITE_SYNC_API?: string } = import.meta.env,
): { http: string; ws: string } {
  if (isApp) {
    if (env.DEV) {
      const http = (env.VITE_SYNC_API || 'http://localhost:8787').replace(/\/+$/, '');
      return { http, ws: http.replace(/^http/, 'ws') };
    }
    return { http: PROD_ORIGIN, ws: PROD_ORIGIN.replace(/^http/, 'ws') };
  }
  return { http: '', ws: `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}` };
}

/**
 * HTTP + WebSocket zum Bereich. `headers` liefert die Anmeldung (in der App `Authorization: Bearer …`, im Browser
 * trägt das Cookie sie). Der WebSocket bekommt ein kurzlebiges Einmal-Ticket, weil Browser dort keine Header setzen können.
 */
export function httpTransport(spaceId: string, base: { http: string; ws: string }, headers: () => Record<string, string> = () => ({})): Transport {
  const root = `/api/spaces/${encodeURIComponent(spaceId)}`;
  const call = async (path: string, init?: RequestInit) => {
    const res = await fetch(`${base.http}${root}${path}`, { ...init, headers: { ...headers(), ...init?.headers }, credentials: 'include' });
    if (!res.ok) throw new HttpStatusError(res.status);
    return res;
  };
  return {
    async fetchUpdates(since, limit) {
      return (await call(`/updates?since=${since}&limit=${limit}`)).json();
    },
    async compact(docId, upToSeq, data) {
      await call('/compact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ docId, upToSeq, data }) });
    },
    connect(h) {
      let ws: WebSocket | null = null;
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true;
        h.onClose();
      };
      void (async () => {
        const { ticket } = (await (await call('/ticket', { method: 'POST' })).json()) as { ticket: string };
        if (closed) return;
        const sock = new WebSocket(`${base.ws}${root}/ws?ticket=${encodeURIComponent(ticket)}`);
        ws = sock;
        sock.onopen = () => h.onOpen();
        sock.onmessage = (e) => typeof e.data === 'string' && h.onMessage(e.data);
        sock.onclose = finish;
        sock.onerror = () => sock.close();
      })().catch((err) => {
        if (closed) return;
        if (isDenied(err)) h.onDenied(err.status);
        else finish();
      });
      return {
        send: (t) => ws?.readyState === WebSocket.OPEN && ws.send(t),
        close: () => {
          if (ws) ws.close();
          else finish();
        },
      };
    },
  };
}
