import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { diffLines, linesOf, wordSteps } from './diff';

interface Block {
  text: string;
  /** Position vor dem Textblock im Dokument. */
  pos: number;
  node: PMNode;
}

function textblocks(parent: PMNode, start: number): Block[] {
  const out: Block[] = [];
  parent.descendants((n, pos) => {
    if (n.isTextblock) {
      out.push({ text: n.textContent, pos: start + pos, node: n });
      return false;
    }
    return true;
  });
  return out;
}

const baseCache = new WeakMap<object, PMNode[]>();
function baseNodes(raw: unknown, schema: Schema): PMNode[] {
  if (!raw || typeof raw !== 'object') return [];
  let nodes = baseCache.get(raw);
  if (!nodes) {
    try {
      nodes = (raw as unknown[]).map((j) => schema.nodeFromJSON(j));
    } catch {
      nodes = [];
    }
    baseCache.set(raw, nodes);
  }
  return nodes;
}

/** Position im Textblock für ein Zeichen-Offset des Textinhalts (nur Textknoten zählen mit). */
function textMap(block: Block): (offset: number) => number {
  const runs: { offset: number; pos: number; len: number }[] = [];
  let offset = 0;
  block.node.descendants((n, pos) => {
    if (n.isText) {
      runs.push({ offset, pos: block.pos + 1 + pos, len: n.text!.length });
      offset += n.text!.length;
    }
  });
  return (o) => {
    for (const r of runs) if (o <= r.offset + r.len) return r.pos + (o - r.offset);
    const last = runs[runs.length - 1];
    return last ? last.pos + last.len : block.pos + 1;
  };
}

const ghost = (cls: string, text: string, tag: 'span' | 'div') => () => {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  el.setAttribute('contenteditable', 'false');
  return el;
};

function build(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'revision') return true;
    const start = pos + 1;
    const blocks = textblocks(node, start);
    const lines = diffLines(linesOf(baseNodes(node.attrs.base, node.type.schema)), blocks.map((b) => b.text));
    const oldTexts = linesOf(baseNodes(node.attrs.base, node.type.schema));
    const end = pos + node.nodeSize - 1;

    lines.forEach((line, i) => {
      if (line.op === 'same') return;
      if (line.op === 'add') {
        const block = blocks[line.newNo! - 1];
        if (!block?.text) return;
        const at = textMap(block);
        if (line.pair === undefined) {
          decos.push(Decoration.inline(at(0), at(block.text.length), { class: 'rev-add' }));
          return;
        }
        let o = 0;
        for (const st of wordSteps(oldTexts[line.pair - 1], block.text)) {
          if (st.op === 'del') decos.push(Decoration.widget(at(o), ghost('rev-del', st.text, 'span'), { side: -1, key: `d${pos}-${i}-${o}-${st.text}` }));
          else {
            if (st.op === 'add' && st.text.trim()) decos.push(Decoration.inline(at(o), at(o + st.text.length), { class: 'rev-add' }));
            o += st.text.length;
          }
        }
      } else if (line.pair === undefined) {
        // Ganz entfernte Zeile: als durchgestrichene Zeile vor der nächsten erhaltenen zeigen.
        const next = lines.slice(i + 1).find((l) => l.newNo !== undefined);
        const anchor = next ? blocks[next.newNo! - 1]?.pos : end;
        const text = line.pieces.map((p) => p.text).join('');
        decos.push(Decoration.widget(anchor ?? end, ghost('rev-ghost', text || '(leere Zeile)', 'div'), { side: -1, key: `g${pos}-${i}-${text}` }));
      }
    });
    return false;
  });
  return DecorationSet.create(doc, decos);
}

const key = new PluginKey<DecorationSet>('revisionMarks');

/** Markiert geänderte Wörter direkt im Text der Korrektur-Blöcke (sichtbar nur in der Ansicht „Markiert“). */
export function revisionMarksPlugin() {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, { doc }) => build(doc),
      apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
    },
    props: { decorations: (state) => key.getState(state) },
  });
}
