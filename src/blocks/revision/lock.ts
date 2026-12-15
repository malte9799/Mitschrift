import type { Editor } from '@tiptap/react';
import { lockRuns } from './ranges';
import { getBlockSelection, setBlockSelection } from '@/editor/BlockSelection';

/** Hält die markierten Blöcke (Block-Auswahl) bzw. die Blöcke der Textauswahl fest. */
export function lockSelection(editor: Editor): boolean {
  const blocks = getBlockSelection(editor.state);
  if (blocks.length) setBlockSelection(editor, []);
  return editor.chain().focus().lockBlocks(blocks).run();
}

/** Wie viele Blöcke das Sperren gerade erfassen würde (für die Beschriftung im Menü). */
export function lockCount(editor: Editor): number {
  const blocks = getBlockSelection(editor.state);
  return lockRuns(editor.state.doc, editor.state.selection, blocks).reduce((n, r) => n + r.count, 0);
}
