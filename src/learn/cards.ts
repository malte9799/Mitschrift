import type { Note } from '@/storage';

export interface LearnCard {
  /** Stabiler Schlüssel: Notiz-ID + Hash der Vorderseite (+ Zähler bei doppelten Vorderseiten). */
  key: string;
  noteId: string;
  noteTitle: string;
  tags: string[];
  front: string;
  back: string;
}

interface JsonNode {
  type?: string;
  attrs?: { cards?: { front?: unknown; back?: unknown }[] };
  content?: JsonNode[];
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const cache = new Map<string, { stamp: string; cards: LearnCard[] }>();

/** Alle Karteikarten einer Notiz. Eine Karte behält ihren Lernstand, solange ihre Vorderseite gleich bleibt. */
export function cardsOf(note: Pick<Note, 'id' | 'title' | 'tags' | 'content' | 'updatedAt'>): LearnCard[] {
  const stamp = `${note.updatedAt}:${note.content.length}:${note.title}:${note.tags.join(',')}`;
  const hit = cache.get(note.id);
  if (hit?.stamp === stamp) return hit.cards;
  const cards: LearnCard[] = [];
  const seen = new Map<string, number>();
  if (note.content.includes('flashcards')) {
    try {
      const walk = (n: JsonNode) => {
        if (n.type === 'flashcards') {
          for (const c of n.attrs?.cards ?? []) {
            const front = typeof c.front === 'string' ? c.front : '';
            const back = typeof c.back === 'string' ? c.back : '';
            if (!front.trim() || !back.trim()) continue;
            const h = hash(front.trim());
            const nth = seen.get(h) ?? 0;
            seen.set(h, nth + 1);
            cards.push({ key: `${note.id}:${h}${nth ? `#${nth}` : ''}`, noteId: note.id, noteTitle: note.title || 'Ohne Titel', tags: note.tags, front, back });
          }
        }
        n.content?.forEach(walk);
      };
      walk(JSON.parse(note.content) as JsonNode);
    } catch {
      /* kaputter Inhalt: keine Karten */
    }
  }
  cache.set(note.id, { stamp, cards });
  return cards;
}

export const allCards = (notes: Note[]) => notes.flatMap(cardsOf);
