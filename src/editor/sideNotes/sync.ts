import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import type * as Y from 'yjs';
import { SIDE_NOTES, mergeSideNotes, putSideNotes, sideNoteMap, writeSideNote } from '@/sync/sideNotes';
import { sideNotesKey, type SideNote } from './model';

/**
 * Hält die Randnotizen des Editors (Plugin-State) und die Map im Y.Doc gleich – nur mit Sync bzw. Teilen.
 * `initial`: die gespeicherten Randnotizen; was die Map noch nicht kennt, wird nachgereicht.
 */
export const SideNotesSync = Extension.create<{ doc: Y.Doc | null; initial: SideNote[] }>({
  name: 'sideNotesSync',

  addOptions() {
    return { doc: null, initial: [] };
  },

  addProseMirrorPlugins() {
    const { doc: ydoc, initial } = this.options;
    if (!ydoc) return [];
    let push = false;
    let pull = false;
    const removed = new Set<string>();
    return [
      new Plugin({
        state: {
          init: () => null,
          apply(tr) {
            const action = tr.getMeta(sideNotesKey) as { type: string; id?: string } | undefined;
            const y = tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
            // Fremder Stand ersetzt den ganzen Text, dabei verrutschen die Positionen: neu aus den Ankern lesen.
            if (y?.isChangeOrigin && !y.isUndoRedoOperation) pull = true;
            else if (action?.type !== 'set' && (action || tr.docChanged)) push = true;
            if (action?.type === 'remove' && action.id) removed.add(action.id);
            return null;
          },
        },
        view(view: EditorView) {
          const map = sideNoteMap(ydoc);
          const notes = () => sideNotesKey.getState(view.state) ?? [];
          const load = () => {
            if (view.isDestroyed) return;
            const current = notes();
            let next: SideNote[];
            try {
              next = mergeSideNotes(current, ydoc, view.state.doc);
            } catch (err) {
              console.warn('[Sync] Randnotizen ließen sich nicht zusammenführen', err);
              return;
            }
            if (JSON.stringify(next) === JSON.stringify(current)) return;
            // `preventUpdate`: fremde Änderungen sind keine Bearbeitung hier (kein neuer Zeitstempel).
            view.dispatch(view.state.tr.setMeta(sideNotesKey, { type: 'set', notes: next }).setMeta('addToHistory', false).setMeta('preventUpdate', true));
          };
          // Zuletzt geschriebene Stände: Unveränderte Objekte (gleiche Referenz, Position nicht verschoben) brauchen keinen Vergleich.
          const written = new Map<string, SideNote>();
          const store = () => {
            if (view.isDestroyed) return;
            const changed = notes().filter((n) => written.get(n.id) !== n);
            if (!changed.length && !removed.size) return;
            ydoc.transact(() => {
              for (const id of removed) {
                map.set(id, null);
                written.delete(id);
              }
              removed.clear();
              for (const n of changed) {
                writeSideNote(ydoc, view.state.doc, n);
                written.set(n.id, n);
              }
            }, SIDE_NOTES);
          };
          const observe = (_: unknown, tr: Y.Transaction) => {
            if (tr.origin !== SIDE_NOTES) queueMicrotask(load);
          };
          map.observe(observe);
          // Erst wenn der Editor den Stand des Y.Docs zeigt. Die gespeicherten Positionen aus `initial` nehmen, nicht die aus dem State.
          const start = setTimeout(() => {
            if (view.isDestroyed) return;
            if (view.editable) putSideNotes(ydoc, view.state.doc, initial, true);
            load();
          });
          return {
            update() {
              // Nach dem Y-Sync, der den Text ins Y.Doc schreibt – darauf zeigen die Anker.
              if (push) queueMicrotask(store);
              if (pull) queueMicrotask(load);
              push = pull = false;
            },
            destroy() {
              clearTimeout(start);
              map.unobserve(observe);
            },
          };
        },
      }),
    ];
  },
});
