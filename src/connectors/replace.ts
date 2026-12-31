/**
 * Text in einer Notiz ersetzen, ohne den Rest anzufassen. Zwei Wege:
 *  1. Reiner Text innerhalb eines Textstücks wird dort ausgetauscht – Formatierung bleibt.
 *  2. Sonst werden nur die betroffenen Blöcke über Markdown neu gebaut – aber nur, wenn sie
 *     den Umweg über Markdown unverändert überstehen. Sonst würde Gestaltung still verloren gehen.
 */
import type { PMNode } from '@/export/model';
import { blocksToMarkdown } from '@/export/text';
import { markdownNodes } from './notes';

export interface Replacement {
  /** Erster ersetzter Block. */
  from: number;
  /** Erster Block dahinter. */
  to: number;
  nodes: PMNode[];
}

const MARKDOWN = /[*_`~[\]#|<>$\\\n]|^\s*([-+>]|\d+\.)\s/;

const count = (hay: string, needle: string) => hay.split(needle).length - 1;

/** Fett/kursiv auf Leerzeichen sieht man nicht und übersteht Markdown nicht – beim Vergleich außen vor. */
function looseSpaces(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  const push = (n: PMNode) => {
    const last = out[out.length - 1];
    if (last?.text && n.text && JSON.stringify(last.marks ?? []) === JSON.stringify(n.marks ?? [])) out[out.length - 1] = { ...last, text: last.text + n.text };
    else out.push(n);
  };
  for (const n of nodes) {
    if (!n.text || n.marks?.some((m) => m.type === 'code')) {
      push(n);
      continue;
    }
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(n.text)!;
    const plain = n.marks?.filter((m) => m.type !== 'bold' && m.type !== 'italic');
    const space = (text: string): PMNode => ({ type: 'text', text, ...(plain?.length ? { marks: plain } : {}) });
    if (lead) push(space(lead));
    if (core) push({ ...n, text: core });
    if (trail) push(space(trail));
  }
  return out;
}

/** Vergleichsform: ohne leere Attribute, Schlüssel sortiert. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([, x]) => x !== null && x !== undefined && x !== false && x !== '')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, x]) => [k, canonical(k === 'content' ? looseSpaces(x as PMNode[]) : x)] as const)
      // Leere `attrs` (z. B. Zeilenhöhe nicht gesetzt) zählen wie fehlende.
      .filter(([k, x]) => k !== 'attrs' || Object.keys(x as object).length > 0),
  );
}
const same = (a: PMNode[], b: PMNode[]) => JSON.stringify(canonical(looseSpaces(a))) === JSON.stringify(canonical(looseSpaces(b)));

/** Alle Textstücke, die `needle` enthalten – je Vorkommen ein Eintrag. */
function textHits(node: PMNode, needle: string, out: PMNode[] = []): PMNode[] {
  if (node.text) for (let i = count(node.text, needle); i > 0; i--) out.push(node);
  for (const child of node.content ?? []) textHits(child, needle, out);
  return out;
}

export async function planReplacement(blocks: PMNode[], oldText: string, newText: string): Promise<Replacement> {
  const hits = count(blocksToMarkdown(blocks), oldText);
  if (!hits) throw new Error('„old_text“ kommt in der Notiz nicht vor. Mit read_note den genauen Wortlaut holen.');
  if (hits > 1) throw new Error(`„old_text“ kommt ${hits}-mal vor. Mehr Text drumherum angeben, damit die Stelle eindeutig ist.`);

  if (newText && !MARKDOWN.test(oldText) && !MARKDOWN.test(newText)) {
    const found = blocks.flatMap((b, i) => textHits(b, oldText).map((node) => ({ i, node })));
    if (found.length === 1) {
      const { i, node } = found[0];
      const swap = (n: PMNode): PMNode =>
        n === node ? { ...n, text: n.text!.replace(oldText, () => newText) } : n.content ? { ...n, content: n.content.map(swap) } : n;
      return { from: i, to: i + 1, nodes: [swap(blocks[i])] };
    }
  }

  // Kleinsten Blockbereich suchen, dessen Markdown die Stelle enthält.
  for (let size = 1; size <= blocks.length; size++) {
    for (let from = 0; from + size <= blocks.length; from++) {
      const range = blocks.slice(from, from + size);
      const md = blocksToMarkdown(range);
      if (!md.includes(oldText)) continue;
      if (!same(await markdownNodes(md), range))
        throw new Error('An dieser Stelle steckt Gestaltung, die Markdown nicht kennt – beim Ersetzen ginge sie verloren. Nur reinen Text innerhalb eines Absatzes oder einer Zelle ersetzen (ohne Markdown-Zeichen).');
      const next = md.replace(oldText, () => newText);
      // Leeres Markdown ergäbe einen leeren Absatz statt „weg“.
      return { from, to: from + size, nodes: next.trim() ? await markdownNodes(next) : [] };
    }
  }
  throw new Error('Diese Stelle lässt sich nicht einzeln ersetzen.');
}
