import { useSyncExternalStore } from 'react';
import type { Editor } from '@tiptap/react';
import type { Note } from '@/storage';
import type { NoteKind } from './noteKind';

/** Was die geöffnete Notiz der Menüleiste zur Verfügung stellt. */
export interface ActiveNote {
  note: Note;
  editor: Editor | null;
  kind: NoteKind;
  /** Präsentation, Handschrift: der unsichtbare Editor dahinter (Export, Agenten-Schreibzugriffe – nicht für Menübefehle). */
  canvasEditor?: Editor | null;
  /** Präsentation, Handschrift: Index der aktuellen Folie bzw. Seite. */
  canvasIndex?: () => number;
  saved: boolean;
  learning: boolean;
  setLearning: (learning: boolean) => void;
  panelOpen: boolean;
  togglePanel: () => void;
  toggleStar: () => void;
  /** Notiz als Vorlage für neue Notizen merken bzw. das wieder aufheben. */
  toggleTemplate: () => void;
  remove: () => void;
  /** Versionsverlauf der Notiz öffnen. */
  openHistory: () => void;
  /** Präsentation starten – am Anfang oder auf der Folie mit der Schreibmarke. */
  present: (fromCursor?: boolean) => void;
  /** Nur Präsentationsnotizen: Vorführen ab Anfang bzw. aktueller Folie, optional mit Referentenansicht. */
  presentDeck?: (from: 'start' | 'slide', presenter?: boolean) => void;
  /** Auswahl für die zweite Notiz rechts öffnen (am Knopf `anchor`). */
  pickSplit: (anchor: HTMLElement) => void;
}

let current: ActiveNote | null = null;
const listeners = new Set<() => void>();

/** Die Notizseite meldet sich hier an (und mit `null` wieder ab). */
export function setActiveNote(next: ActiveNote | null) {
  current = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const getActiveNote = () => current;

export function useActiveNote() {
  return useSyncExternalStore(subscribe, () => current);
}

/** Event, mit dem die Menüleiste das Suchfeld der Seitenleiste fokussiert. */
export const FOCUS_SEARCH_EVENT = 'mitschrift:focus-search';
