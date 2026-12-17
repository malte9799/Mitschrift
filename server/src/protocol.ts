import { DEFAULT_PAGE, MAX_AWARE_BYTES, MAX_UPDATE_BYTES, type SpaceStore } from './store';

export type SpaceRole = 'owner' | 'editor' | 'viewer';
export const roleCanWrite = (role: SpaceRole) => role === 'owner' || role === 'editor';

const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Größte erlaubte Textnachricht (Base64 von MAX_UPDATE_BYTES plus Umschlag). */
export const MAX_MESSAGE_CHARS = Math.ceil((MAX_UPDATE_BYTES * 4) / 3) + 512;

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Ergebnis einer Client-Nachricht: Antwort an den Absender und/oder Weitergabe an alle anderen. */
export interface MessageResult {
  reply?: string;
  broadcast?: string;
}

const err = (message: string, id?: number, code?: string): MessageResult => ({ reply: JSON.stringify({ t: 'error', id, message, code }) });

export const PAUSED_MESSAGE = 'Sync pausiert – Abo des Besitzers abgelaufen';

/**
 * Client → Server (JSON-Text):
 *   { t: 'update', id, docId, data }  → speichern, `ack` zurück, an andere als `update` weiter
 *   { t: 'aware', data }              → nur weiterreichen (Cursor), nichts speichern
 * Ist der Bereich pausiert (Abo des Besitzers abgelaufen), antwortet `update` mit `{ t: 'error', code: 'paused' }`.
 */
export function handleClientMessage(store: SpaceStore, raw: string, role: SpaceRole = 'editor', paused = false): MessageResult {
  if (raw.length > MAX_MESSAGE_CHARS) return err('Nachricht zu groß');
  let msg: { t?: string; id?: number; docId?: string; data?: string };
  try {
    msg = JSON.parse(raw);
  } catch {
    return err('Ungültiges JSON');
  }
  if (msg.t === 'update') {
    if (!roleCanWrite(role)) return err('Nur Lesezugriff', msg.id);
    // Abo des Besitzers abgelaufen: nur lesen. Der Client behält die Änderung in seiner Warteschlange.
    if (paused) return err(PAUSED_MESSAGE, msg.id, 'paused');
    if (typeof msg.docId !== 'string' || !DOC_ID.test(msg.docId) || typeof msg.data !== 'string') return err('Ungültiges Update', msg.id);
    let bytes: Uint8Array;
    try {
      bytes = fromB64(msg.data);
    } catch {
      return err('Ungültige Daten', msg.id);
    }
    if (bytes.byteLength > MAX_UPDATE_BYTES) return err('Update zu groß', msg.id);
    const seq = store.append(msg.docId, bytes);
    return {
      reply: JSON.stringify({ t: 'ack', id: msg.id, seq }),
      broadcast: JSON.stringify({ t: 'update', seq, docId: msg.docId, data: msg.data }),
    };
  }
  if (msg.t === 'aware') {
    if (typeof msg.data !== 'string' || msg.data.length > Math.ceil((MAX_AWARE_BYTES * 4) / 3)) return err('Ungültige Präsenz');
    return { broadcast: JSON.stringify({ t: 'aware', data: msg.data }) };
  }
  return err('Unbekannte Nachricht');
}

export function listUpdates(store: SpaceStore, since: number, limit: number) {
  const { updates, more } = store.list(since, limit || DEFAULT_PAGE);
  return { updates: updates.map((u) => ({ seq: u.seq, docId: u.docId, data: toB64(u.data) })), more };
}

export function compactDoc(store: SpaceStore, body: { docId?: string; upToSeq?: number; data?: string }) {
  if (typeof body.docId !== 'string' || !DOC_ID.test(body.docId) || typeof body.data !== 'string' || !Number.isFinite(body.upToSeq)) {
    throw new Error('Ungültige Anfrage');
  }
  return { seq: store.compact(body.docId, Number(body.upToSeq), fromB64(body.data)) };
}

/** Verbindungen eines Nutzers (für das Entfernen aus dem Bereich); jede trägt `{ role, userId }` als Anhang. */
export interface Socket {
  deserializeAttachment(): unknown;
  serializeAttachment?(value: unknown): void;
  close(code?: number, reason?: string): void;
}

/** Neue Rolle für die offenen Verbindungen eines Mitglieds (sonst gälte bis zum Neuverbinden die alte). Gibt zurück, wie viele es waren. */
export function setSocketRole(sockets: Socket[], userId: string, role: SpaceRole): number {
  let n = 0;
  for (const ws of sockets) {
    const att = ws.deserializeAttachment() as { userId?: string } | null;
    if (att?.userId !== userId) continue;
    ws.serializeAttachment?.({ ...att, role });
    n++;
  }
  return n;
}

/** Schließt alle Verbindungen des Nutzers (4403 = kein Zugriff mehr) und gibt zurück, wie viele es waren. */
export function kickUser(sockets: Socket[], userId: string): number {
  let n = 0;
  for (const ws of sockets) {
    if ((ws.deserializeAttachment() as { userId?: string } | null)?.userId !== userId) continue;
    try {
      ws.close(4403, 'Aus dem Bereich entfernt');
    } catch {
      /* schon zu */
    }
    n++;
  }
  return n;
}
