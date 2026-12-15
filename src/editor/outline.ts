import type { Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';

export interface OutlineItem {
  pos: number;
  level: number;
  text: string;
  /** Direkt unter dem Dokument (nur diese Abschnitte lassen sich verschieben). */
  topLevel: boolean;
  /** Ende des Abschnitts (bis zur nächsten gleich- oder höherrangigen Überschrift); nur bei `topLevel`. */
  end: number;
}

/** Alle Überschriften der Notiz in Dokumentreihenfolge – auch die in Spalten oder Callouts. */
export function outlineOf(editor: Editor): OutlineItem[] {
  const doc = editor.state.doc;
  const items: OutlineItem[] = [];
  doc.descendants((n, pos, parent) => {
    if (n.type.name === 'heading') items.push({ pos, level: n.attrs.level as number, text: n.textContent.trim(), topLevel: parent === doc, end: pos + n.nodeSize });
    return !n.isTextblock;
  });
  // Abschnittsende der obersten Überschriften.
  const tops = items.filter((i) => i.topLevel);
  for (let i = 0; i < tops.length; i++) {
    const next = tops.slice(i + 1).find((t) => t.level <= tops[i].level);
    tops[i].end = next ? next.pos : doc.content.size;
  }
  return items;
}

export function jumpTo(editor: Editor, pos: number) {
  editor.chain().focus().setTextSelection(pos + 1).run();
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Ändert die Ebene einer Überschrift um `delta` (1–3). */
export function shiftLevel(editor: Editor, pos: number, delta: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== 'heading') return;
  const level = Math.min(3, Math.max(1, (node.attrs.level as number) + delta));
  if (level === node.attrs.level) return;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, level }));
}

/** Verschiebt einen ganzen Abschnitt (Überschrift samt Inhalt) vor den vorigen bzw. hinter den nächsten gleichrangigen. */
export function moveSection(editor: Editor, items: OutlineItem[], item: OutlineItem, dir: -1 | 1): boolean {
  const { state } = editor;
  const tops = items.filter((i) => i.topLevel);
  const idx = tops.indexOf(item);
  if (idx < 0) return false;
  let from: number;
  let to: number;
  let first: [number, number];
  let second: [number, number];
  if (dir < 0) {
    // Vorgänger: letzte Überschrift davor mit gleicher oder höherer Ebene – muss gleiche Ebene haben.
    const prev = [...tops.slice(0, idx)].reverse().find((t) => t.level <= item.level);
    if (!prev || prev.level !== item.level) return false;
    from = prev.pos;
    to = item.end;
    first = [item.pos, item.end];
    second = [prev.pos, item.pos];
  } else {
    const next = tops.find((t) => t.pos === item.end);
    if (!next || next.level !== item.level) return false;
    from = item.pos;
    to = next.end;
    first = [next.pos, next.end];
    second = [item.pos, item.end];
  }
  const part = ([a, b]: [number, number]) => state.doc.slice(a, b).content;
  const content: Fragment = part(first).append(part(second));
  const tr = state.tr.replaceWith(from, to, content);
  // Cursor bleibt in der verschobenen Überschrift.
  const newPos = dir < 0 ? from : from + (first[1] - first[0]);
  editor.view.dispatch(tr);
  editor.commands.setTextSelection(newPos + 1);
  return true;
}
