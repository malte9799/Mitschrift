import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { noteHref } from '@/app/noteLinks';
import { PresentationLinkView } from './PresentationLinkView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    presentationLink: {
      /** Fügt eine Karte ein, die live eine vorhandene Präsentationsnotiz zeigt. */
      insertPresentationLink: (attrs: { noteId: string; title: string }) => ReturnType;
    };
  }
}

/** Verweis auf eine Präsentationsnotiz: zeigt deren Folien live, ohne sie zu kopieren. */
export const PresentationLinkNode = Node.create({
  name: 'presentationLink',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      noteId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-note-id') ?? '',
        renderHTML: (a) => ({ 'data-note-id': a.noteId }),
      },
      // Zuletzt bekannter Titel – für Export/Zwischenablage, die die Notizliste nicht kennen.
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-title') ?? '',
        renderHTML: (a) => (a.title ? { 'data-title': a.title } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-presentation-link]' }];
  },

  // Außerhalb von Mitschrift bleibt es ein normaler Link.
  renderHTML({ node, HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-presentation-link': '' }), ['a', { href: noteHref(node.attrs.noteId) }, node.attrs.title || 'Präsentation']];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PresentationLinkView);
  },

  addCommands() {
    return {
      insertPresentationLink:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs }),
    };
  },
});
