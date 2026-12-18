/** Radieren: sammelt die Änderungen einer Geste im Speicher, geschrieben wird einmal beim Loslassen. */
import { eraseFromStroke, newId, strokeBounds, strokeHit, type Box, type InkStroke } from '../model';
import type { EraserMode } from './toolState';

/** Teilt zu lange Segmente, damit „genau“ auch bei Formen (wenige Eckpunkte) Teilstücke trifft. */
export function densify(s: InkStroke, maxSeg = 3): InkStroke {
  const p = s.pts;
  let need = false;
  for (let i = 3; i < p.length; i += 3) if (Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]) > maxSeg) need = true;
  if (!need) return s;
  const out: number[] = [p[0], p[1], p[2]];
  for (let i = 3; i < p.length; i += 3) {
    const n = Math.ceil(Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2]) / maxSeg);
    for (let j = 1; j <= n; j++) {
      const t = j / n;
      out.push(p[i - 3] + (p[i] - p[i - 3]) * t, p[i - 2] + (p[i + 1] - p[i - 2]) * t, p[i - 1] + (p[i + 2] - p[i - 1]) * t);
    }
  }
  return { ...s, pts: out };
}

const inBox = (b: Box, x: number, y: number, r: number) => x >= b.x - r && x <= b.x + b.w + r && y >= b.y - r && y <= b.y + b.h + r;

export class EraseSession {
  /** Ursprungs-ID → verbleibende Teilstücke (leer = ganz entfernt). */
  readonly changed = new Map<string, InkStroke[]>();
  private bounds = new WeakMap<InkStroke, Box>();
  private readonly strokes: InkStroke[];

  constructor(
    strokes: InkStroke[],
    private mode: EraserMode,
  ) {
    this.strokes = strokes;
  }

  private box(s: InkStroke) {
    let b = this.bounds.get(s);
    if (!b) this.bounds.set(s, (b = strokeBounds(s)));
    return b;
  }

  /** Radierer-Kreis anwenden. Gibt `true` zurück, wenn sich etwas geändert hat. */
  apply(x: number, y: number, r: number): boolean {
    let any = false;
    for (const orig of this.strokes) {
      if (this.mode === 'highlighter' && orig.tool !== 'highlighter') continue;
      const cur = this.changed.get(orig.id) ?? [orig];
      if (!cur.length) continue;
      if (this.mode === 'precise') {
        const next: InkStroke[] = [];
        let hit = false;
        for (const piece of cur) {
          if (!inBox(this.box(piece), x, y, r)) {
            next.push(piece);
            continue;
          }
          const parts = eraseFromStroke(densify(piece), x, y, r);
          if (parts === null) next.push(piece);
          else {
            hit = true;
            next.push(...parts.map((p, i) => (i === 0 ? { ...p, id: piece.id } : { ...p, id: newId() })));
          }
        }
        if (hit) {
          this.changed.set(orig.id, next);
          any = true;
        }
      } else if (inBox(this.box(orig), x, y, r) && strokeHit(orig, x, y, r)) {
        this.changed.set(orig.id, []);
        any = true;
      }
    }
    return any;
  }

  /** Entlang einer Strecke radieren (dicht genug, dass nichts übersprungen wird). */
  line(x0: number, y0: number, x1: number, y1: number, r: number): boolean {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.ceil(d / Math.max(1, r * 0.6)));
    let any = false;
    for (let i = 1; i <= n; i++) any = this.apply(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, r) || any;
    return any;
  }

  /** Ansicht für den Tinten-Canvas: betroffene Striche aus, Teilstücke dazu. */
  view() {
    const extra: InkStroke[] = [];
    this.changed.forEach((v) => extra.push(...v));
    return { hidden: new Set(this.changed.keys()), extra };
  }
}
