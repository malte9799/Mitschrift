import type { Note } from '@/storage';
import { isDeckNote } from './deckNote';
import { isInkContent } from '@/blocks/ink/model';

/** Art einer Notiz: Fließtext, Präsentation oder Handschrift (am Inhalt erkannt, kein eigenes Feld). */
export type NoteKind = 'text' | 'deck' | 'ink';

const MAX = 3000;
const cache = new Map<string, boolean>();

/** Ist die Notiz eine Handschrift-Notiz? Je Bearbeitungsstand nur einmal geprüft. */
export function isInkNote(note: Pick<Note, 'id' | 'updatedAt' | 'content'>): boolean {
  if (!note.content || !note.content.includes('"ink"')) return false;
  const key = `${note.id}:${note.updatedAt}:${note.content.length}`;
  let hit = cache.get(key);
  if (hit === undefined) {
    hit = isInkContent(note.content);
    if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, hit);
  }
  return hit;
}

export function noteKind(note: Pick<Note, 'id' | 'updatedAt' | 'content'>): NoteKind {
  if (isDeckNote(note)) return 'deck';
  if (isInkNote(note)) return 'ink';
  return 'text';
}

/** Symbol je Notizart (Seitenleiste, Befehlspalette, Startseite). */
export function noteKindIcon(kind: NoteKind): 'present' | 'pencil' | 'note' {
  return kind === 'deck' ? 'present' : kind === 'ink' ? 'pencil' : 'note';
}
