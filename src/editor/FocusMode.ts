import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { getFocus, subscribeFocus } from '@/app/focusMode';

const key = new PluginKey<DecorationSet>('focusMode');

/**
 * Fokus-Modus im Editor: dunkelt alle obersten Blöcke außer dem mit der Schreibmarke ab und hält die Zeile mit dem
 * Cursor beim Tippen vertikal in der Mitte (Schreibmaschinen-Scroll). Nur aktiv, wenn der Modus eingeschaltet ist.
 */
export const FocusMode = Extension.create({
  name: 'focusMode',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, old, _prev, state) {
            const f = getFocus();
            if (!f.on || !f.dim) return DecorationSet.empty;
            if (!tr.docChanged && !tr.selectionSet && old !== DecorationSet.empty && !tr.getMeta(key)) return old;
            const { from, to } = state.selection;
            const decos: Decoration[] = [];
            state.doc.forEach((node, offset) => {
              const end = offset + node.nodeSize;
              const active = from <= end && to >= offset;
              if (!active) decos.push(Decoration.node(offset, end, { class: 'is-dim' }));
            });
            return DecorationSet.create(state.doc, decos);
          },
        },
        props: {
          decorations: (state) => key.getState(state),
        },
        view(view) {
          // Beim Ein-/Ausschalten Dekorationen neu berechnen.
          const off = subscribeFocus(() => view.dispatch(view.state.tr.setMeta(key, true)));
          return {
            update(v, prev) {
              const f = getFocus();
              if (!f.on || !f.typewriter || !v.hasFocus()) return;
              if (prev.selection.eq(v.state.selection) && prev.doc.eq(v.state.doc)) return;
              const scroller = v.dom.closest<HTMLElement>('.note-screen');
              if (!scroller) return;
              // Nach dem Rendern messen.
              requestAnimationFrame(() => {
                try {
                  const caret = v.coordsAtPos(v.state.selection.head);
                  const box = scroller.getBoundingClientRect();
                  const diff = (caret.top + caret.bottom) / 2 - (box.top + box.height / 2);
                  if (Math.abs(diff) > 24) scroller.scrollBy({ top: diff, behavior: 'smooth' });
                } catch {
                  /* Position nicht mehr gültig */
                }
              });
            },
            destroy: off,
          };
        },
      }),
    ];
  },
});
