/**
 * Woher die geteilten Notizen kommen: aus dem Sync (Vault mit Sync, Notizen hängen schon an Y.Docs) oder direkt aus dem
 * Speicher des Vaults (Vault ohne Sync, siehe localNotes.ts). Die Vermittlung zur Freigabe (shareRelay.ts) kennt nur diese Schnittstelle.
 */
import type { OpenNote, SyncEngine } from './engine';

export interface SourceMeta {
  title: string;
  parentId: string | null;
}

export interface NoteSource {
  ready: Promise<void>;
  hasNote(id: string): boolean;
  /** `null`, wenn es die Notiz nicht (mehr) gibt oder sie im Papierkorb liegt. */
  getMeta(id: string): SourceMeta | null;
  noteIds(): string[];
  openNote(id: string): Promise<OpenNote>;
  /** Ruft `cb`, wenn sich die Liste der Notizen oder ein Titel/Elternknoten ändert. */
  subscribe(cb: () => void): () => void;
  /**
   * Nur Quellen ohne Sync: gleicht den Inhalt im Speicher mit dem Y.Doc ab (nach dem Empfang des Raum-Stands), damit Änderungen, die
   * ohne Mitschrift (anderer Editor im Ordner) oder bei geschlossener App entstanden, ankommen – ohne Text zu verdoppeln.
   */
  alignContent?(id: string): Promise<void>;
}

/** Sync-Engine als Quelle (Vault mit Sync). */
export function engineSource(engine: SyncEngine): NoteSource {
  return {
    ready: engine.ready,
    hasNote: (id) => engine.hasNote(id) && !engine.getMeta(id)?.deleted,
    getMeta(id) {
      const m = engine.getMeta(id);
      return m && !m.deleted ? { title: m.title, parentId: m.parentId ?? null } : null;
    },
    noteIds: () => engine.noteIds().filter((id) => !engine.getMeta(id)?.deleted),
    openNote: (id) => engine.openNote(id),
    subscribe(cb) {
      engine.index.on('update', cb);
      return () => engine.index.off('update', cb);
    },
  };
}

/** Notiz und alle Unterseiten (Baum nach `parentId`), Wurzel zuerst. Schutz gegen Zyklen. */
export function subtreeIds(source: Pick<NoteSource, 'noteIds' | 'getMeta'>, rootId: string): string[] {
  const kids = new Map<string, string[]>();
  for (const id of source.noteIds()) {
    const p = source.getMeta(id)?.parentId;
    if (p) kids.set(p, [...(kids.get(p) ?? []), id]);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
    for (const c of kids.get(id) ?? []) walk(c);
  };
  walk(rootId);
  return out;
}
