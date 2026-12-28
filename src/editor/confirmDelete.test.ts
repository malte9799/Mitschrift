// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { confirmDialog } from '@/ui/Dialog';
import { ConfirmDelete } from './ConfirmDelete';

vi.mock('@/ui/Dialog', () => ({ confirmDialog: vi.fn(async () => true) }));
// Zieht sonst die ganze Oberfläche der beiden Blöcke mit.
vi.mock('@/blocks/presentation/ops', () => ({ deckOfNode: () => null }));
vi.mock('@/blocks/ink/ops', () => ({ inkOfNode: () => null }));

/** Zwei Editoren auf zwei Y.Docs, die sich gegenseitig abgleichen – wie zwei Geräte mit derselben geteilten Notiz. */
let editors: Editor[] = [];
function pair() {
  const a = new Y.Doc();
  const b = new Y.Doc();
  a.on('update', (u: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(b, u, 'remote'));
  b.on('update', (u: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(a, u, 'remote'));
  const make = (doc: Y.Doc) =>
    new Editor({ element: document.createElement('div'), extensions: [StarterKit.configure({ undoRedo: false }), TableKit, Collaboration.configure({ document: doc }), ConfirmDelete] });
  editors = [make(a), make(b)];
  editors[0].commands.setContent('<p>davor</p><table><tr><td><p>x</p></td></tr></table><p>danach</p>');
  return editors;
}

const hasTable = (e: Editor) => e.getJSON().content!.some((n) => n.type === 'table');
function deleteTable(e: Editor) {
  let at = -1;
  e.state.doc.forEach((n, pos) => n.type.name === 'table' && (at = pos));
  e.view.dispatch(e.state.tr.delete(at, at + e.state.doc.nodeAt(at)!.nodeSize));
}
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => vi.mocked(confirmDialog).mockClear());
afterEach(() => editors.forEach((e) => e.destroy()));

describe('Lösch-Nachfrage mit Sync', () => {
  it('fragt nur auf dem Gerät, das löscht – das andere übernimmt still', async () => {
    const [a, b] = pair();
    expect(hasTable(b)).toBe(true);
    deleteTable(a);
    await settle();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(hasTable(a)).toBe(false);
    expect(hasTable(b)).toBe(false);
    b.commands.insertContentAt(1, 'neu ');
    expect(hasTable(a)).toBe(false);
    expect(hasTable(b)).toBe(false);
  });
});
