import type { Editor } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { openInlineEditorSoon } from '../inlineEdit';

/** Merkt sich, dass der gleich entstehende Formel-Block offen starten soll. */
let openBlockIn: Editor | null = null;

export function takeOpenMathBlock(editor: Editor): boolean {
  if (openBlockIn !== editor) return false;
  openBlockIn = null;
  return true;
}

/** Formel im Text → eigener Block; der Text davor und dahinter bleibt in eigenen Zeilen. */
export function mathToBlock(editor: Editor, pos: number) {
  const { state } = editor;
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'mathInline') return;
  const $pos = state.doc.resolve(pos);
  const line = $pos.parent;
  const parts: PMNode[] = [];
  const before = line.content.cut(0, $pos.parentOffset);
  const after = line.content.cut($pos.parentOffset + node.nodeSize);
  if (before.size) parts.push(line.copy(before));
  parts.push(state.schema.nodes.mathBlock.create({ latex: node.attrs.latex }));
  if (after.size) parts.push(line.copy(after));

  const container = $pos.node(-1);
  const index = $pos.index(-1);
  const fits = () => container.canReplace(index, index + 1, Fragment.from(parts));
  // Listenpunkte müssen mit einem Absatz beginnen.
  if (!fits()) parts.unshift(state.schema.nodes.paragraph.create());
  if (!fits()) return;

  let at = $pos.before();
  for (const part of parts) {
    if (part.type.name === 'mathBlock') break;
    at += part.nodeSize;
  }
  openBlockIn = editor;
  editor.view.dispatch(state.tr.replaceWith($pos.before(), $pos.after(), parts));
}

/** Formel-Block → Formel im Text, in einer eigenen Zeile. */
export function mathToInline(editor: Editor, pos: number) {
  const { state } = editor;
  const node = state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'mathBlock') return;
  const latex = String(node.attrs.latex).replace(/\s*\n\s*/g, ' ');
  const line = state.schema.nodes.paragraph.create(null, state.schema.nodes.mathInline.create({ latex }));
  editor.view.dispatch(state.tr.replaceWith(pos, pos + node.nodeSize, line));
  openInlineEditorSoon(editor, pos + 1);
}
