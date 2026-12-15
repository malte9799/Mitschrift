import type { Note } from '@/storage';
import { noteText } from '@/app/noteText';

/** Klein, ohne Akzente: „Übung“ → „ubung“. Suche und Vergleich laufen darüber, damit „uebung“/„Ubung“ nicht stört. */
export const norm = (s: string) => s.toLocaleLowerCase('de').normalize('NFD').replace(/[̀-ͯ]/g, '');

const MAX = 3000;
const textCache = new Map<string, string>();

/** Titel und Inhalt einer Notiz in normalisierter Form – je Bearbeitungsstand nur einmal berechnet. */
export function searchText(note: Pick<Note, 'id' | 'updatedAt' | 'title' | 'content'>): { title: string; body: string } {
  const key = `${note.id}:${note.updatedAt}:${note.title.length}:${note.content.length}`;
  let hit = textCache.get(key);
  if (!hit) {
    hit = JSON.stringify([norm(note.title), norm(noteText(note))]);
    if (textCache.size >= MAX) textCache.delete(textCache.keys().next().value as string);
    textCache.set(key, hit);
  }
  const [title, body] = JSON.parse(hit) as [string, string];
  return { title, body };
}

interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string }[];
  content?: JsonNode[];
}

/** Was in einer Notiz vorkommt: Blocktypen („taskList“, „image“ …) und Marken („link“), dazu „openTask“ für offene Aufgaben. */
const featureCache = new Map<string, Set<string>>();

export function noteFeatures(note: Pick<Note, 'id' | 'updatedAt' | 'content'>): Set<string> {
  const key = `${note.id}:${note.updatedAt}:${note.content.length}`;
  let set = featureCache.get(key);
  if (set) return set;
  set = new Set<string>();
  if (note.content) {
    try {
      const walk = (n: JsonNode) => {
        if (n.type) set!.add(n.type);
        if (n.type === 'taskItem' && n.attrs?.checked !== true) set!.add('openTask');
        for (const m of n.marks ?? []) set!.add(m.type);
        n.content?.forEach(walk);
      };
      walk(JSON.parse(note.content));
    } catch {
      /* kaputtes JSON: keine Merkmale */
    }
  }
  if (featureCache.size >= MAX) featureCache.delete(featureCache.keys().next().value as string);
  featureCache.set(key, set);
  return set;
}
