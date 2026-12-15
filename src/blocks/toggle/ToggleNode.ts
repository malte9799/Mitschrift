import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { ToggleView } from './ToggleView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    toggleBlock: {
      insertToggle: () => ReturnType;
      /** Löst den Aufklapp-Block an `pos` (sonst den um den Cursor) auf: Titel wird Absatz, Inhalt bleibt stehen. */
      unwrapToggle: (pos?: number) => ReturnType;
    };
  }
}

/**
 * Aufklapp-Block: sichtbarer Titel (z. B. eine Frage) + verborgener Inhalt.
 * Mit `quiz` (Standard) startet er im Lernmodus immer zugeklappt – zum Selbst-Abfragen;
 * ohne verhält er sich dort wie ein gewöhnlicher Aufklapp-Block.
 */
export const ToggleNode = Node.create({
  name: 'toggleBlock',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: '',
        parseHTML: (el) => el.querySelector(':scope > summary')?.textContent ?? '',
        rendered: false,
      },
      open: { default: true, rendered: false },
      quiz: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-quiz') !== 'false',
        renderHTML: (attrs) => (attrs.quiz === false ? { 'data-quiz': 'false' } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'details[data-toggle]', contentElement: 'div' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return ['details', mergeAttributes(HTMLAttributes, { 'data-toggle': '' }), ['summary', {}, node.attrs.summary], ['div', 0]];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleView);
  },

  addCommands() {
    return {
      insertToggle:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name, attrs: { summary: '' }, content: [{ type: 'paragraph' }] }),

      unwrapToggle:
        (pos) =>
        ({ state, tr, dispatch }) => {
          let at = -1;
          let toggle: PMNode | null = null;
          if (pos !== undefined) {
            const n = state.doc.nodeAt(pos);
            if (n?.type.name === this.name) [at, toggle] = [pos, n];
          } else {
            const $from = state.selection.$from;
            for (let d = $from.depth; d > 0; d--) {
              if ($from.node(d).type.name === this.name) {
                [at, toggle] = [$from.before(d), $from.node(d)];
                break;
              }
            }
            const n = state.doc.nodeAt(state.selection.from);
            if (!toggle && n?.type.name === this.name) [at, toggle] = [state.selection.from, n];
          }
          if (!toggle) return false;
          if (!dispatch) return true;

          const blocks: PMNode[] = [];
          const summary = (toggle.attrs.summary as string).trim();
          if (summary) blocks.push(state.schema.nodes.paragraph.create(null, state.schema.text(summary)));
          toggle.content.forEach((child) => {
            // Leere Absätze (z. B. der unberührte Platzhalter) nicht mitnehmen.
            if (!(child.type.name === 'paragraph' && child.content.size === 0)) blocks.push(child);
          });
          if (!blocks.length) blocks.push(state.schema.nodes.paragraph.create());

          tr.replaceWith(at, at + toggle.nodeSize, blocks);
          tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
          return true;
        },
    };
  },
});
