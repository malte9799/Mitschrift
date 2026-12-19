/**
 * Zuordnung der Objekte zweier Folien für „Morphen“ – rein und deterministisch.
 * Jedes alte Objekt wird höchstens einem neuen zugeordnet (1:1). Läufe von streng nach locker:
 *  a) gleiche Kennung, b) Bilder mit gleicher Quelle, c) Texte mit gleichem Inhalt,
 *  d) gleiche Form bzw. Bild, e) ähnliche Texte, f) andere Formart (Form↔Form),
 *  g) Objektart wechselt (Form↔Bild/Text, Text↔Text) – nur bei deutlicher räumlicher Nähe.
 */
import { SLIDE_H, slideWidth, type Aspect, type MorphOptions, type RichDoc, type SlideElement } from '../model';

export type MatchKind = 'id' | 'src' | 'text' | 'same' | 'similar' | 'shape' | 'cross';

export interface MorphPair {
  from: SlideElement;
  to: SlideElement;
  kind: MatchKind;
}

export interface MorphPlan {
  pairs: MorphPair[];
  /** Alte Objekte ohne Gegenstück (blenden aus). */
  removed: SlideElement[];
  /** Neue Objekte ohne Gegenstück (blenden ein). */
  added: SlideElement[];
}

type RichNode = { type?: string; text?: string; content?: RichNode[] };

/** Absätze eines Rich-Text-Dokuments als reiner Text (Zeilenumbruch zwischen Absätzen). */
export function docText(doc: RichDoc | undefined): string {
  const out: string[] = [];
  const walk = (n: RichNode, line: string[]) => {
    if (n.type === 'text') line.push(n.text ?? '');
    else if (n.type === 'hardBreak') line.push('\n');
    else if (n.type === 'paragraph' || n.type === 'heading') {
      const l: string[] = [];
      n.content?.forEach((c) => walk(c, l));
      out.push(l.join(''));
    } else n.content?.forEach((c) => walk(c, line));
  };
  ((doc?.content as RichNode[] | undefined) ?? []).forEach((n) => walk(n, []));
  return out.join('\n');
}

export const textOf = (el: SlideElement): string => (el.type === 'image' ? '' : docText(el.doc));
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const words = (s: string) => new Set(norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean));

export function jaccard(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  x.forEach((w) => y.has(w) && n++);
  return n / (x.size + y.size - n);
}

const isEmptyText = (el: SlideElement) => el.type === 'text' && !norm(textOf(el));

interface Geo {
  cx: number;
  cy: number;
  w: number;
  h: number;
}
const geo = (el: SlideElement): Geo => ({ cx: el.x + el.w / 2, cy: el.y + Math.max(el.h, 1) / 2, w: Math.max(el.w, 1), h: Math.max(el.h, 1) });

/** 0–1: wie nah liegen die Mittelpunkte (relativ zur Foliendiagonale). */
function proximity(a: Geo, b: Geo, diag: number): number {
  return Math.max(0, 1 - Math.hypot(a.cx - b.cx, a.cy - b.cy) / diag);
}
/** 0–1: ähnliche Größe. */
function sizeSim(a: Geo, b: Geo): number {
  return (Math.min(a.w, b.w) / Math.max(a.w, b.w)) * (Math.min(a.h, b.h) / Math.max(a.h, b.h));
}
/** Überdeckung (Schnittfläche / kleinere Fläche). */
function overlap(a: Geo, b: Geo): number {
  const ix = Math.max(0, Math.min(a.cx + a.w / 2, b.cx + b.w / 2) - Math.max(a.cx - a.w / 2, b.cx - b.w / 2));
  const iy = Math.max(0, Math.min(a.cy + a.h / 2, b.cy + b.h / 2) - Math.max(a.cy - a.h / 2, b.cy - b.h / 2));
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h);
}

interface Pass {
  kind: MatchKind;
  /** Passt das Paar zum Lauf? Gibt die Bewertung zurück oder `null`. */
  score: (a: SlideElement, b: SlideElement, ga: Geo, gb: Geo, diag: number) => number | null;
}

const PASSES: Pass[] = [
  { kind: 'id', score: (a, b) => (a.id === b.id ? 1 : null) },
  { kind: 'src', score: (a, b, ga, gb, d) => (a.type === 'image' && b.type === 'image' && a.src && a.src === b.src ? 1 + proximity(ga, gb, d) : null) },
  { kind: 'text', score: (a, b, ga, gb, d) => (a.type === 'text' && b.type === 'text' && norm(textOf(a)) === norm(textOf(b)) ? 1 + proximity(ga, gb, d) : null) },
  {
    kind: 'same',
    score: (a, b, ga, gb, d) => {
      const same = (a.type === 'shape' && b.type === 'shape' && a.shape === b.shape) || (a.type === 'image' && b.type === 'image');
      if (!same) return null;
      const s = 0.6 * proximity(ga, gb, d) + 0.4 * sizeSim(ga, gb);
      return s >= 0.35 ? s : null;
    },
  },
  {
    kind: 'similar',
    score: (a, b, ga, gb, d) => {
      if (a.type !== 'text' || b.type !== 'text') return null;
      const j = jaccard(textOf(a), textOf(b));
      return j >= 0.3 ? 0.7 * j + 0.3 * proximity(ga, gb, d) : null;
    },
  },
  {
    kind: 'shape',
    score: (a, b, ga, gb, d) => {
      if (a.type !== 'shape' || b.type !== 'shape') return null;
      const s = 0.6 * proximity(ga, gb, d) + 0.4 * sizeSim(ga, gb);
      return s >= 0.3 ? s : null;
    },
  },
  {
    kind: 'cross',
    score: (_a, _b, ga, gb, d) => {
      const o = overlap(ga, gb);
      const p = proximity(ga, gb, d);
      if (o < 0.1 && p < 0.8) return null;
      return 0.5 * Math.min(o, 1) + 0.5 * p;
    },
  },
];

export interface PlanOptions {
  aspect: Aspect;
  morph?: MorphOptions;
}

/** Ordnet die Objekte der alten Folie denen der neuen zu. */
export function planMorph(oldEls: readonly SlideElement[], newEls: readonly SlideElement[], opts: PlanOptions): MorphPlan {
  const W = slideWidth(opts.aspect);
  const diag = Math.hypot(W, SLIDE_H);
  const onlyId = opts.morph?.match === 'id';
  const freeOld = new Set(oldEls.map((_, i) => i).filter((i) => !isEmptyText(oldEls[i])));
  const freeNew = new Set(newEls.map((_, i) => i).filter((i) => !isEmptyText(newEls[i]) && !newEls[i].build));
  const geoOld = oldEls.map(geo);
  const geoNew = newEls.map(geo);
  const found: { i: number; j: number; kind: MatchKind }[] = [];

  for (const pass of onlyId ? PASSES.slice(0, 1) : PASSES) {
    const cand: { i: number; j: number; s: number }[] = [];
    freeOld.forEach((i) =>
      freeNew.forEach((j) => {
        const s = pass.score(oldEls[i], newEls[j], geoOld[i], geoNew[j], diag);
        if (s !== null) cand.push({ i, j, s });
      }),
    );
    cand.sort((a, b) => b.s - a.s || a.j - b.j || a.i - b.i);
    for (const c of cand) {
      if (!freeOld.has(c.i) || !freeNew.has(c.j)) continue;
      freeOld.delete(c.i);
      freeNew.delete(c.j);
      found.push({ ...c, kind: pass.kind });
    }
  }

  found.sort((a, b) => a.j - b.j);
  const usedOld = new Set(found.map((f) => f.i));
  const usedNew = new Set(found.map((f) => f.j));
  return {
    pairs: found.map((f) => ({ from: oldEls[f.i], to: newEls[f.j], kind: f.kind })),
    removed: oldEls.filter((_, i) => !usedOld.has(i)),
    added: newEls.filter((_, j) => !usedNew.has(j)),
  };
}

/* ------------------------------------------------------------- Text-Teile */

export interface Token {
  text: string;
}

/** Zerlegt Text in Wörter bzw. Zeichen (Leerraum zählt nicht als Teil). */
export function tokenize(text: string, mode: 'word' | 'char'): string[] {
  const parts = text.split(/\s+/).filter(Boolean);
  return mode === 'word' ? parts : parts.flatMap((p) => Array.from(p));
}

/** Gleiche Teile in Reihenfolge (längste gemeinsame Teilfolge): Paare aus (alt, neu). */
export function lcsPairs(a: readonly string[], b: readonly string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const t: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push([i++, j++]);
    } else if (t[i + 1][j] >= t[i][j + 1]) i++;
    else j++;
  }
  return out;
}

/* ----------------------------------------------------------------- Umrisse */

/** Weg um die Mittelachse: Punktliste umdrehen, falls gegen den Uhrzeigersinn. */
function area(p: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % p.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

/**
 * Bringt zwei gleich lange Umrisse (Punkte in 0–1) in gleiche Laufrichtung und
 * verschiebt den Startpunkt von `b` so, dass die Summe der Abstände minimal ist.
 */
export function alignOutline(a: [number, number][], b: [number, number][]): [number, number][] {
  let q = b.slice();
  if (Math.sign(area(a)) !== Math.sign(area(q))) q = q.reverse();
  const n = q.length;
  let best = 0;
  let bestD = Infinity;
  for (let o = 0; o < n; o++) {
    let d = 0;
    for (let i = 0; i < n; i++) {
      const p = q[(i + o) % n];
      d += (a[i][0] - p[0]) ** 2 + (a[i][1] - p[1]) ** 2;
    }
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return q.map((_, i) => q[(i + best) % n]);
}
