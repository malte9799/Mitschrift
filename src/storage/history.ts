import type { NotePatch, NoteVersion, StorageAdapter } from './types';

/** Pro Notiz so viele Stände behalten; ältere fallen weg. */
export const KEEP_VERSIONS = 80;
/** Nach so langer Pause zählt die nächste Bearbeitung als neue Sitzung: der Stand davor wird gesichert. */
const IDLE_MS = 10 * 60_000;
/** Auch bei durchgehendem Schreiben mindestens so oft sichern. */
const PERIOD_MS = 30 * 60_000;

/** Wann diese App-Sitzung zuletzt einen Stand dieser Notiz gesichert hat. */
const lastCapture = new Map<string, number>();

/**
 * Sichert den Stand einer Notiz *vor* einer Änderung des Inhalts – nach einer Pause oder spätestens alle 30 Minuten.
 * So enthält der Verlauf, was vor jeder Schreibsitzung dastand. `force` sichert ohne Wartezeit (vor dem Wiederherstellen).
 * Ein Fehler beim Sichern darf das Speichern der Notiz nie verhindern.
 */
export async function captureBeforeUpdate(adapter: StorageAdapter, id: string, patch: NotePatch, force = false) {
  try {
    if (patch.content === undefined) return;
    const prev = await adapter.getNote(id);
    if (!prev || !prev.content.trim() || prev.content === patch.content) return;
    const now = Date.now();
    const due = force || now - prev.updatedAt >= IDLE_MS || now - (lastCapture.get(id) ?? 0) >= PERIOD_MS;
    if (!due) return;
    const [latest] = await adapter.listVersions(id);
    lastCapture.set(id, now);
    if (latest?.content === prev.content) return;
    await adapter.addVersion({ noteId: id, at: prev.updatedAt, title: prev.title, content: prev.content }, KEEP_VERSIONS);
  } catch (err) {
    console.warn('Mitschrift: Versionsverlauf konnte nicht gesichert werden', err);
  }
}

export type { NoteVersion };
