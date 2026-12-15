import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { jsonAttr } from '../jsonAttr';
import { collectionStopEvent } from '../collection/CollectionNode';
import { NoteCollectionView } from './NoteCollectionView';
import type { View } from '../collection/model';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    noteCollection: {
      insertNoteCollection: () => ReturnType;
    };
  }
}

/**
 * Notizen-Datenbank: alle Notizen als Zeilen einer Sammlung, mit ihren Eigenschaften als Spalten. Eigene Ansichten
 * (Tabelle, Board, Galerie, Liste, Kalender) samt Filtern, Sortierung und Gruppen liegen in diesem Block.
 */
export const NoteCollectionNode = Node.create({
  name: 'noteCollection',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      /** Eigene Ansichten je Blatt-ID. */
      views: jsonAttr<Record<string, View[]>>('views', {}),
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-note-collection]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-note-collection': '' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteCollectionView, { stopEvent: collectionStopEvent });
  },

  addCommands() {
    return {
      insertNoteCollection:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
});
