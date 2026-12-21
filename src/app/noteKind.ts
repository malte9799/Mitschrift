import type { Note } from '@/storage';
import type { IconName } from '@/ui/Icon';
import { isInkContent, inkNoteContent } from '@/blocks/ink/model';
import { noteText } from './noteText';
import { isPresentationContent, presentationNoteContent } from '@/blocks/presentation/model';

/** Art einer Notiz: Fließtext, Präsentation oder Handschrift (am Inhalt erkannt, kein eigenes Feld). */
export type NoteKind = 'text' | 'deck' | 'ink';

const MAX = 3000;
const cache = new Map<string, NoteKind>();

export function contentKind(content: string): NoteKind {
  if (!content) return 'text';
  if (content.includes('"presentation"') && isPresentationContent(content)) return 'deck';
  if (content.includes('"ink"') && isInkContent(content)) return 'ink';
  return 'text';
}

type KindNote = Pick<Note, 'id' | 'updatedAt' | 'content'>;

/** Je Bearbeitungsstand nur einmal geprüft. */
export function noteKind(note: KindNote): NoteKind {
  const key = `${note.id}:${note.updatedAt}:${note.content?.length ?? 0}`;
  let hit = cache.get(key);
  if (hit === undefined) {
    hit = contentKind(note.content);
    if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, hit);
  }
  return hit;
}

export const isDeckNote = (note: KindNote) => noteKind(note) === 'deck';

/** Symbol je Notizart – überall gleich (Seitenleiste, Tabs, Suche, Übersicht, Auswahl-Listen). */
export const KIND_ICON: Record<NoteKind, IconName> = { text: 'note', deck: 'present', ink: 'pencil' };
export const noteIcon = (note: KindNote): IconName => KIND_ICON[noteKind(note)];

/** Was sich neu anlegen lässt, in fester Reihenfolge für alle Menüs. */
export const NEW_KINDS: { kind: NoteKind; label: string; hint: string; icon: IconName; content: () => string }[] = [
  { kind: 'text', label: 'Neue Notiz', hint: 'Text, Blöcke, Aufgaben', icon: KIND_ICON.text, content: () => '' },
  { kind: 'deck', label: 'Neue Präsentation', hint: 'Folien gestalten und vorführen', icon: KIND_ICON.deck, content: presentationNoteContent },
  { kind: 'ink', label: 'Neue Handschrift', hint: 'Mit Stift oder Maus auf Seiten schreiben', icon: KIND_ICON.ink, content: inkNoteContent },
];

/** Kurzer Text für Listen. Handschrift hat keinen lesbaren Text – statt „Noch kein Inhalt“ die Seitenzahl. */
export function noteSnippet(note: KindNote, max: number): string {
  if (noteKind(note) === 'ink') {
    const n = note.content.split('"type":"inkPage"').length - 1;
    return n === 1 ? '1 Seite Handschrift' : `${n} Seiten Handschrift`;
  }
  return noteText(note).slice(0, max);
}
