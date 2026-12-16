/**
 * Steht eine Markierung am Anfang oder Ende einer Zeile, gibt es daneben keine Stelle für den Cursor: er klebt
 * am Kasten und Tippen verlängert ihn. Hier bekommt jeder Rand zwei Halte – im Kasten und daneben.
 * Mitten im Fließtext bleibt alles wie gewohnt.
 */
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { MarkType, Node } from '@tiptap/pm/model';

/** Der Cursor steht an einem Zeilenrand, an dem eine Markierung beginnt oder endet. */
function edge(state: EditorState, type: MarkType) {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const before = $from.nodeBefore;
  const after = $from.nodeAfter;
  const lineEnd = (n: Node | null) => !n || n.type.name === 'hardBreak';
  const marked = (n: Node | null) => (n ? type.isInSet(n.marks) : undefined);
  const side = lineEnd(after) && marked(before) ? 'end' : lineEnd(before) && marked(after) ? 'start' : null;
  if (!side) return null;
  const current = state.storedMarks ?? $from.marks();
  return { side, pos: $from.pos, mark: marked(side === 'end' ? before : after)!, current, inside: !!type.isInSet(current) };
}

export function markerEdge(type: MarkType) {
  return new Plugin({
    key: new PluginKey('markerEdge'),
    props: {
      handleKeyDown(view, event) {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return false;
        const at = edge(view.state, type);
        if (!at) return false;
        // Nach außen heißt: am Ende nach rechts, am Anfang nach links.
        const outwards = event.key === (at.side === 'end' ? 'ArrowRight' : 'ArrowLeft');
        if (outwards !== at.inside) return false;
        view.dispatch(view.state.tr.setStoredMarks(outwards ? type.removeFromSet(at.current) : at.mark.addToSet(at.current)));
        return true;
      },
      // Klick in den freien Platz neben dem Kasten: daneben, nicht darin.
      handleClick(view, pos, event) {
        if ((event.target as HTMLElement).closest?.('[data-highlight]') || event.shiftKey) return false;
        const tr: Transaction = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos)));
        const at = edge(view.state.apply(tr), type);
        if (!at) return false;
        view.dispatch(tr.setStoredMarks(type.removeFromSet(at.current)));
        view.focus();
        return true;
      },
      // Ein leeres Element außerhalb des Kastens, damit der Cursor sichtbar daneben steht.
      decorations(state) {
        const at = edge(state, type);
        if (!at || at.inside) return null;
        const gap = () => {
          const el = document.createElement('span');
          el.className = 'c-marker-gap';
          el.dataset.side = at.side;
          return el;
        };
        return DecorationSet.create(state.doc, [Decoration.widget(at.pos, gap, { side: at.side === 'end' ? -1 : 1, marks: [], key: `marker-${at.side}` })]);
      },
    },
  });
}
