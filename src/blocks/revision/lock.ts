import type { Editor } from '@tiptap/react';
import { getBlockSelection, setBlockSelection } from '@/editor/BlockSelection';

/** Hält die markierten Blöcke (Block-Auswahl) bzw. die Blöcke der Textauswahl fest. */
export function lockSelection(editor: Editor): boolean {
  const blocks = getBlockSelection(editor.state);
  if (blocks.length) setBlockSelection(editor, []);
  return editor.chain().focus().lockBlocks(blocks).run();
}
