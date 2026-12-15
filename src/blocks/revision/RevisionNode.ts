import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import { jsonAttr } from '../jsonAttr';
import { RevisionView } from './RevisionView';
import { revisionMarksPlugin } from './marks';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    revision: {
      /** Markierten Text (oder den aktuellen Block) festhalten: ab jetzt wird jede Änderung gegen diese Fassung verglichen. */
      setRevision: () => ReturnType;
      /** Löst die Korrektur an `pos` auf: der aktuelle Text bleibt stehen. */
      unwrapRevision: (pos: number) => ReturnType;
    };
  }
}

/**
 * Korrektur-Block: hält die Fassung zum Zeitpunkt des Festhaltens fest (`base`), der Inhalt darin
 * bleibt ganz normal bearbeitbar. Die Ansicht „Änderungen“ zeigt den Unterschied wie ein Git-Diff.
 */
export const RevisionNode = Node.create({
  name: 'revision',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return { base: jsonAttr<JSONContent[]>('base', []) };
  },

  parseHTML() {
    return [{ tag: 'div[data-revision]', contentElement: (el) => el.querySelector<HTMLElement>(':scope > .revision-body') ?? el }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-revision': '', class: 'revision' }), ['div', { class: 'revision-body' }, 0]];
  },

  addProseMirrorPlugins() {
    return [revisionMarksPlugin()];
  },

  addNodeView() {
    return ReactNodeViewRenderer(RevisionView);
  },

  addCommands() {
    return {
      setRevision:
        () =>
        ({ state, commands }) => {
          const { $from, $to } = state.selection;
          const range = $from.blockRange($to);
          if (!range) return false;
          const base = state.doc.slice(range.start, range.end).content.toJSON() as JSONContent[];
          return commands.wrapIn(this.name, { base });
        },

      unwrapRevision:
        (pos) =>
        ({ state, tr, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (node?.type.name !== this.name) return false;
          if (dispatch) dispatch(tr.replaceWith(pos, pos + node.nodeSize, node.content).scrollIntoView());
          return true;
        },
    };
  },
});
