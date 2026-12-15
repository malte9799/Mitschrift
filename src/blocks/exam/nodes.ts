import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { jsonAttr } from '../jsonAttr';
import { MatchingView } from './MatchingView';
import { OrderingView } from './OrderingView';
import { FreetextView } from './FreetextView';

export interface MatchPair {
  left: string;
  right: string;
}
export interface FreeQuestion {
  question: string;
  /** Musterlösung. */
  sample: string;
  /** Stichwörter, die in einer guten Antwort vorkommen sollten (durch Komma getrennt). */
  keywords: string;
}

export const emptyPairs = (): MatchPair[] => [
  { left: '', right: '' },
  { left: '', right: '' },
];
export const emptyFree = (): FreeQuestion => ({ question: '', sample: '', keywords: '' });

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    examBlocks: {
      insertMatching: () => ReturnType;
      insertOrdering: () => ReturnType;
      insertFreetext: () => ReturnType;
    };
  }
}

/** Baut einen Datenblock-Knoten (Attribute als JSON, Ansicht als React-Komponente). */
function dataNode(name: string, dataAttr: string, attrs: () => Record<string, unknown>, view: Parameters<typeof ReactNodeViewRenderer>[0], defaults: Record<string, unknown>) {
  return Node.create({
    name,
    group: 'block',
    atom: true,
    selectable: true,
    addAttributes() {
      return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, jsonAttr(k, v)]));
    },
    parseHTML() {
      return [{ tag: `div[data-${dataAttr}]` }];
    },
    renderHTML({ HTMLAttributes }) {
      return ['div', mergeAttributes(HTMLAttributes, { [`data-${dataAttr}`]: '' })];
    },
    addNodeView() {
      return ReactNodeViewRenderer(view);
    },
    addCommands() {
      const cmd =
        () =>
        ({ commands }: { commands: { insertContent: (c: unknown) => boolean } }) =>
          commands.insertContent({ type: name, attrs: attrs() });
      return { [`insert${name[0].toUpperCase()}${name.slice(1)}`]: cmd } as never;
    },
  });
}

/** Zuordnen: Begriffe links, Antworten rechts – per Klick zusammenstecken. */
export const MatchingNode = dataNode('matching', 'matching', () => ({ pairs: emptyPairs() }), MatchingView, { pairs: emptyPairs() });
/** Reihenfolge: Schritte in die richtige Abfolge bringen. */
export const OrderingNode = dataNode('ordering', 'ordering', () => ({ question: '', items: ['', '', ''] }), OrderingView, { question: '', items: ['', '', ''] });
/** Freitext: eigene Antwort schreiben, mit Musterlösung und Stichwort-Check vergleichen. */
export const FreetextNode = dataNode('freetext', 'freetext', () => ({ questions: [emptyFree()] }), FreetextView, { questions: [emptyFree()] });
