import type { Node as PMNode } from '@tiptap/pm/model';

/** Textzeilen eines Blocks: jeder Textblock (Absatz, Überschrift, Listenpunkt …) ergibt eine Zeile. */
export function linesOf(nodes: PMNode[]): string[] {
  const out: string[] = [];
  const walk = (n: PMNode) => {
    if (n.isTextblock) out.push(n.textContent);
    else if (!n.isLeaf) n.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

export type Op = 'same' | 'add' | 'del';

function lcsDiff<T>(a: T[], b: T[], eq: (x: T, y: T) => boolean): { op: Op; a?: number; b?: number }[] {
  const n = a.length;
  const m = b.length;
  // Gemeinsamen Anfang und Rest abschneiden: der Normalfall (kleine Änderung) bleibt so schnell.
  let start = 0;
  while (start < n && start < m && eq(a[start], b[start])) start++;
  let endA = n;
  let endB = m;
  while (endA > start && endB > start && eq(a[endA - 1], b[endB - 1])) {
    endA--;
    endB--;
  }
  const w = endB - start + 1;
  const rows = endA - start;
  const cols = endB - start;
  const table = new Uint32Array((rows + 1) * w);
  for (let i = rows - 1; i >= 0; i--)
    for (let j = cols - 1; j >= 0; j--)
      table[i * w + j] = eq(a[start + i], b[start + j]) ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);

  const out: { op: Op; a?: number; b?: number }[] = [];
  for (let i = 0; i < start; i++) out.push({ op: 'same', a: i, b: i });
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && eq(a[start + i], b[start + j])) {
      out.push({ op: 'same', a: start + i, b: start + j });
      i++;
      j++;
    } else if (j < cols && (i === rows || table[i * w + j + 1] >= table[(i + 1) * w + j])) {
      out.push({ op: 'add', b: start + j });
      j++;
    } else {
      out.push({ op: 'del', a: start + i });
      i++;
    }
  }
  for (let k = 0; k < n - endA; k++) out.push({ op: 'same', a: endA + k, b: endB + k });
  return out;
}

export interface Piece {
  text: string;
  /** Wort, das sich gegenüber der anderen Seite geändert hat. */
  changed: boolean;
}

export interface DiffLine {
  op: Op;
  /** Zeilennummern (1-basiert) im Original bzw. in der aktuellen Fassung. */
  oldNo?: number;
  newNo?: number;
  pieces: Piece[];
  /** Bei wortweise verglichenen Zeilen: Nummer der Partnerzeile auf der anderen Seite. */
  pair?: number;
}

const tokens = (s: string) => s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];

type Step = { op: Op; text: string };

/** Gleiche Schritte in Folge zusammenfassen. */
function mergeSteps(steps: Step[]): Step[] {
  const out: Step[] = [];
  const push = (s: Step) => {
    const last = out[out.length - 1];
    if (last && last.op === s.op) last.text += s.text;
    else out.push({ ...s });
  };
  for (let i = 0; i < steps.length; ) {
    if (steps[i].op === 'same') {
      push(steps[i++]);
      continue;
    }
    // Ersetzung: erst das Entfernte, dann das Neue (wie im Git-Diff), nicht je nach Zufall kreuz und quer.
    let del = '';
    let add = '';
    while (i < steps.length && steps[i].op !== 'same') {
      if (steps[i].op === 'del') del += steps[i].text;
      else add += steps[i].text;
      i++;
    }
    if (del) push({ op: 'del', text: del });
    if (add) push({ op: 'add', text: add });
  }
  return out;
}

/**
 * Vergleich als Schrittfolge (gleich / neu / entfernt) in Lesereihenfolge: erst wortweise, dann werden
 * ersetzte Wörter Buchstabe für Buchstabe verglichen („Zellbiologie“ → „Zellbeiologie“ ergibt nur das neue „e“).
 */
export function wordSteps(oldText: string, newText: string): Step[] {
  const a = tokens(oldText);
  const b = tokens(newText);
  const words: Step[] = lcsDiff(a, b, (x, y) => x === y).map((st) => ({ op: st.op, text: st.op === 'add' ? b[st.b!] : a[st.a!] }));

  const out: Step[] = [];
  for (let i = 0; i < words.length; ) {
    if (words[i].op === 'same') {
      out.push(words[i++]);
      continue;
    }
    const run: Step[] = [];
    while (i < words.length && words[i].op !== 'same') run.push(words[i++]);
    const del = run.filter((s) => s.op === 'del').map((s) => s.text).join('');
    const add = run.filter((s) => s.op === 'add').map((s) => s.text).join('');
    const ca = Array.from(del);
    const cb = Array.from(add);
    if (!ca.length || !cb.length || ca.length * cb.length > 90000) {
      out.push(...run);
      continue;
    }
    const chars = lcsDiff(ca, cb, (x, y) => x === y);
    const common = chars.filter((c) => c.op === 'same').length;
    // Nur wenn die Wörter wirklich verwandt sind; sonst bleibt es beim ganzen Wort.
    if (common < 0.7 * Math.max(ca.length, cb.length)) {
      out.push(...run);
      continue;
    }
    out.push(...chars.map((c): Step => ({ op: c.op, text: c.op === 'add' ? cb[c.b!] : ca[c.a!] })));
  }
  return mergeSteps(out);
}

/** Vergleich zweier Zeilen für die Diff-Ansicht: Teile mit `changed` sind neu bzw. entfernt. */
function wordDiff(oldText: string, newText: string): { del: Piece[]; add: Piece[] } {
  const del: Piece[] = [];
  const add: Piece[] = [];
  for (const step of wordSteps(oldText, newText)) {
    if (step.op === 'same') {
      del.push({ text: step.text, changed: false });
      add.push({ text: step.text, changed: false });
    } else if (step.op === 'del') del.push({ text: step.text, changed: true });
    else add.push({ text: step.text, changed: true });
  }
  return { del: merge(del), add: merge(add) };
}

function merge(pieces: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const p of pieces) {
    const last = out[out.length - 1];
    if (last && last.changed === p.changed) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
}

/** Wie `git diff`: entfernte Zeilen (−), neue Zeilen (+), unveränderte als Umfeld. */
export function diffLines(oldLines: string[], newLines: string[]): DiffLine[] {
  const steps = lcsDiff(oldLines, newLines, (x, y) => x === y);
  const out: DiffLine[] = [];
  let i = 0;
  while (i < steps.length) {
    const s = steps[i];
    if (s.op === 'same') {
      out.push({ op: 'same', oldNo: s.a! + 1, newNo: s.b! + 1, pieces: [{ text: oldLines[s.a!], changed: false }] });
      i++;
      continue;
    }
    // Zusammenhängenden Block aus Löschungen/Ergänzungen sammeln und der Reihe nach paaren.
    const dels: number[] = [];
    const adds: number[] = [];
    while (i < steps.length && steps[i].op !== 'same') {
      if (steps[i].op === 'del') dels.push(steps[i].a!);
      else adds.push(steps[i].b!);
      i++;
    }
    const pairs = Math.min(dels.length, adds.length);
    const delLines: DiffLine[] = [];
    const addLines: DiffLine[] = [];
    for (let k = 0; k < dels.length; k++) {
      const partner = k < pairs ? adds[k] : undefined;
      const text = oldLines[dels[k]];
      let pieces: Piece[] = [{ text, changed: true }];
      let addPieces: Piece[] | null = null;
      if (partner !== undefined) {
        const w = wordDiff(text, newLines[partner]);
        // Nur wortweise zeigen, wenn die Zeilen überhaupt verwandt sind – sonst ganze Zeile ersetzt.
        if (w.del.some((p) => !p.changed && p.text.trim())) {
          pieces = w.del;
          addPieces = w.add;
        }
      }
      delLines.push({ op: 'del', oldNo: dels[k] + 1, pieces, pair: addPieces ? partner! + 1 : undefined });
      if (partner !== undefined) addLines[k] = { op: 'add', newNo: partner + 1, pieces: addPieces ?? [{ text: newLines[partner], changed: true }], pair: addPieces ? dels[k] + 1 : undefined };
    }
    for (let k = pairs; k < adds.length; k++) addLines[k] = { op: 'add', newNo: adds[k] + 1, pieces: [{ text: newLines[adds[k]], changed: true }] };
    out.push(...delLines, ...addLines);
  }
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  return { added: lines.filter((l) => l.op === 'add').length, removed: lines.filter((l) => l.op === 'del').length };
}
