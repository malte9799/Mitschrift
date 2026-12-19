/** Zustand des Folien-Editors; die allgemeinen Bedienelemente kommen aus `blocks/workspace`. */
import { createContext, useContext, useEffect, useReducer } from 'react';
import type { Editor } from '@tiptap/react';
import type { Deck, RichDoc, Slide, SlideData, SlideElement, Theme } from '../model';
import type { DeckRef } from '../ops';

export * from '@/blocks/workspace/ui';

/** Gemeinsamer Zustand für Leiste, Fläche und Informationen. */
export interface PE {
  ref: DeckRef;
  deck: Deck;
  theme: Theme;
  slide: Slide;
  index: number;
  editable: boolean;
  mobile: boolean;
  selection: string[];
  selected: SlideElement[];
  setSelection: (ids: string[]) => void;
  setActive: (i: number | string) => void;
  editingId: string | null;
  startEdit: (id: string, char?: string) => void;
  editingChar: () => string | undefined;
  /** Schreibt den Text zurück und beendet die Bearbeitung. */
  finishEdit: (id: string, doc: RichDoc) => void;
  /** Beendet eine laufende Textbearbeitung (übernimmt den Text). */
  commitEdit: () => void;
  textEditor: Editor | null;
  setTextEditor: (e: Editor | null) => void;
  /** Elemente der aktiven Folie ändern (eine Transaktion). */
  patch: (ids: string[], fn: (el: SlideElement) => Partial<SlideElement>) => void;
  insertImage: (src: string) => void;
  /** Daten der aktiven Folie ändern (eine Transaktion). */
  updateSlide: (fn: (d: SlideData) => SlideData) => void;
}
export const PECtx = createContext<PE | null>(null);
export function usePE(): PE {
  const v = useContext(PECtx);
  if (!v) throw new Error('PECtx fehlt');
  return v;
}

/** Rendert neu, wenn sich der Zustand eines TipTap-Editors ändert (Auswahl, Marks). */
export function useEditorTick(editor: Editor | null) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!editor) return;
    editor.on('transaction', tick);
    editor.on('selectionUpdate', tick);
    return () => {
      editor.off('transaction', tick);
      editor.off('selectionUpdate', tick);
    };
  }, [editor]);
}
