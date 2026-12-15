import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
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
      /** Hält beliebig viele Blöcke fest (Block-Auswahl `positions` oder Textauswahl): Text bleibt, Änderungen werden markiert. */
      lockBlocks: (positions?: number[]) => ReturnType;
      /** Aktuelle Fassung der Korrektur an `pos` als neue Grundlage festhalten. */
      rebaseRevision: (pos: number) => ReturnType;
      /** Korrektur an `pos` auf die festgehaltene Fassung zurücksetzen. */
      restoreRevision: (pos: number) => ReturnType;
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
    return {
      base: jsonAttr<JSONContent[]>('base', []),
      /** Festgehalten ohne eigenen Kopf: nur ein Rahmen mit Schloss, der Text bleibt, wo er ist. */
      lock: {
        default: false,
        parseHTML: (el: HTMLElement) => el.hasAttribute('data-lock'),
        renderHTML: (attrs: Record<string, unknown>) => (attrs.lock ? { 'data-lock': '' } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-revision]', contentElement: (el) => el.querySelector<HTMLElement>(':scope > .revision-body') ?? el }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-revision': '', class: node.attrs.lock ? 'revision is-lock' : 'revision' }), ['div', { class: 'revision-body' }, 0]];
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

      lockBlocks:
        (positions) =>
        ({ state, tr, dispatch }) => {
          const { doc, selection } = state;
          // Auf oberster Ebene zusammenhängende Blöcke: von der ersten bis zur letzten betroffenen.
          const tops = positions?.length ? positions.map((p) => doc.resolve(Math.min(p + 1, doc.content.size)).index(0)) : [selection.$from.index(0), selection.$to.index(0)];
          const first = Math.min(...tops);
          const last = Math.max(...tops);
          let from = 0;
          for (let i = 0; i < first; i++) from += doc.child(i).nodeSize;
          let to = from;
          let locked = false;
          for (let i = first; i <= last; i++) {
            if (doc.child(i).type.name === this.name) locked = true;
            to += doc.child(i).nodeSize;
          }
          if (locked || to <= from) return false;
          const content = doc.slice(from, to).content;
          if (dispatch) {
            tr.replaceWith(from, to, this.type.create({ base: content.toJSON(), lock: true }, content));
            dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1))).scrollIntoView());
          }
          return true;
        },

      rebaseRevision:
        (pos) =>
        ({ state, tr, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (node?.type.name !== this.name) return false;
          if (dispatch) dispatch(tr.setNodeMarkup(pos, undefined, { ...node.attrs, base: node.content.toJSON() }));
          return true;
        },

      restoreRevision:
        (pos) =>
        ({ state, tr, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (node?.type.name !== this.name) return false;
          const base = ((node.attrs.base ?? []) as unknown[]).map((j) => state.schema.nodeFromJSON(j));
          if (!base.length) return false;
          if (dispatch) dispatch(tr.replaceWith(pos + 1, pos + node.nodeSize - 1, Fragment.from(base)));
          return true;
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
