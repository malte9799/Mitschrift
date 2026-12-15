import type { Node as PMNode } from '@tiptap/pm/model';
import type { Selection } from '@tiptap/pm/state';

export interface LockRun {
  from: number;
  to: number;
  /** Anzahl der Blöcke auf oberster Ebene. */
  count: number;
}

/**
 * Welche Blöcke gesperrt würden: die Blöcke auf oberster Ebene von der ersten bis zur letzten betroffenen
 * (Block-Auswahl `positions` oder Textauswahl). Bereits gesperrte bzw. Korrektur-Blöcke bleiben wie sie sind;
 * die Blöcke dazwischen und davor/danach werden je als zusammenhängender Abschnitt gesperrt.
 */
export function lockRuns(doc: PMNode, selection: Selection, positions?: number[]): LockRun[] {
  const tops = positions?.length ? positions.map((p) => doc.resolve(Math.min(p, doc.content.size)).index(0)) : [selection.$from.index(0), selection.$to.index(0)];
  const first = Math.max(0, Math.min(...tops));
  const last = Math.min(doc.childCount - 1, Math.max(...tops));
  const runs: LockRun[] = [];
  let pos = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const node = doc.child(i);
    if (i >= first && i <= last && node.type.name !== 'revision') {
      const prev = runs[runs.length - 1];
      if (prev && prev.to === pos) {
        prev.to += node.nodeSize;
        prev.count++;
      } else runs.push({ from: pos, to: pos + node.nodeSize, count: 1 });
    }
    pos += node.nodeSize;
  }
  return runs.flatMap((run) => trimEmpty(doc, run));
}

const isEmptyParagraph = (n: PMNode) => n.type.name === 'paragraph' && n.childCount === 0;

/** Leere Absätze am Anfang und Ende eines Abschnitts (z. B. die Schlusszeile der Notiz) bleiben ungesperrt. */
function trimEmpty(doc: PMNode, run: LockRun): LockRun[] {
  const nodes: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => {
    if (pos >= run.from && pos < run.to) nodes.push({ node, pos });
  });
  let a = 0;
  let b = nodes.length;
  while (a < b && isEmptyParagraph(nodes[a].node)) a++;
  while (b > a && isEmptyParagraph(nodes[b - 1].node)) b--;
  if (a >= b) return [];
  const last = nodes[b - 1];
  return [{ from: nodes[a].pos, to: last.pos + last.node.nodeSize, count: b - a }];
}
