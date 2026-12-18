import type { Note } from '@/storage';
import { isPresentationContent } from '@/blocks/presentation/model';

const MAX = 3000;
const cache = new Map<string, boolean>();

/** Ist die Notiz eine Präsentation? Je Bearbeitungsstand nur einmal geprüft. */
export function isDeckNote(note: Pick<Note, 'id' | 'updatedAt' | 'content'>): boolean {
  if (!note.content || !note.content.includes('"presentation"')) return false;
  const key = `${note.id}:${note.updatedAt}:${note.content.length}`;
  let hit = cache.get(key);
  if (hit === undefined) {
    hit = isPresentationContent(note.content);
    if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, hit);
  }
  return hit;
}
