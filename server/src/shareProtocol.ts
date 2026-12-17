/**
 * Nachrichten-Regeln eines Freigabe-Raums (ohne D1, damit auch die Client-Tests sie nutzen können). Siehe shares.ts.
 */
import { handleClientMessage, type MessageResult } from './protocol';
import type { SpaceStore } from './store';

/** `viewer` liest nur; `editor` schreibt (Bearbeiten-Link oder Mitglieder-Gerät, das Änderungen vermittelt). */
export type ShareRole = 'viewer' | 'editor';
/** Größe des Freigabe-Raums (verschlüsselte Bytes), hart begrenzt. */
export const SHARE_MAX_BYTES = 25 * 1024 * 1024;

/**
 * Wie `handleClientMessage`, mit den Regeln einer Freigabe:
 *  - Betrachter schreiben nie und bleiben unsichtbar (ihre Präsenz wird nicht weitergegeben),
 *  - ein Notiz-Raum hält genau ein Dokument (die Dokument-ID des ersten Updates; andere werden abgelehnt); ein Ordner-Raum (`multi`) beliebig viele,
 *  - Obergrenze für die Gesamtgröße.
 */
export function handleShareMessage(store: SpaceStore, raw: string, role: ShareRole, paused = false, maxBytes = SHARE_MAX_BYTES, multi = false): MessageResult {
  let t: string | undefined;
  let docId: unknown;
  let id: number | undefined;
  try {
    const m = JSON.parse(raw) as { t?: string; docId?: unknown; id?: number };
    t = m.t;
    docId = m.docId;
    id = m.id;
  } catch {
    /* handleClientMessage meldet den Fehler */
  }
  if (t === 'aware' && role === 'viewer') return {};
  if (t === 'update' && role === 'editor' && !paused) {
    const first = store.list(0, 1).updates[0]?.docId;
    if (!multi && first !== undefined && docId !== first) return { reply: JSON.stringify({ t: 'error', id, message: 'Diese Freigabe enthält nur ein Dokument.' }) };
    if (store.usage().bytes > maxBytes) return { reply: JSON.stringify({ t: 'error', id, message: 'Diese Freigabe ist voll.', code: 'full' }) };
  }
  return handleClientMessage(store, raw, role, paused);
}
