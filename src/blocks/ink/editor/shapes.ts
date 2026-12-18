/**
 * Formerkennung („Halten zum Begradigen“ und Form-Werkzeug): Linie, Rechteck, Ellipse/Kreis, Dreieck.
 * Reine Funktionen auf flachen Punkten (x, y, Druck, …) in Seiten-pt.
 */

export type ShapeKind = 'line' | 'rect' | 'ellipse' | 'triangle';
export interface ShapeResult {
  kind: ShapeKind;
  /** Flach: x, y, 0.5, … (geschlossene Formen wiederholen den ersten Punkt). */
  pts: number[];
}

type P = [number, number];

const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function segDist(p: P, a: P, b: P): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas–Peucker (offener Linienzug). */
export function simplify(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts.slice();
  let maxD = 0;
  let idx = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], a, b);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= eps) return [a, b];
  const left = simplify(pts.slice(0, idx + 1), eps);
  const right = simplify(pts.slice(idx), eps);
  return [...left.slice(0, -1), ...right];
}

function toPoints(flat: number[]): P[] {
  const out: P[] = [];
  for (let i = 0; i + 1 < flat.length; i += 3) {
    const p: P = [flat[i], flat[i + 1]];
    const last = out[out.length - 1];
    if (!last || dist(last, p) > 0.01) out.push(p);
  }
  return out;
}

function pathLength(pts: P[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

const flat = (pts: P[]) => pts.flatMap(([x, y]) => [x, y, 0.5]);

/** Mittlerer Abstand der Punkte zum geschlossenen Polygon. */
function polyError(pts: P[], poly: P[]): number {
  let sum = 0;
  for (const p of pts) {
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) best = Math.min(best, segDist(p, poly[i], poly[(i + 1) % poly.length]));
    sum += best;
  }
  return sum / pts.length;
}

/** Gerade vom Anfang zum Ende (Textmarker-Halten). `null`, wenn der Strich zu kurz ist. */
export function straightLine(pts: number[]): ShapeResult | null {
  const p = toPoints(pts);
  if (p.length < 2) return null;
  const a = p[0];
  const b = p[p.length - 1];
  if (dist(a, b) < 12) return null;
  return { kind: 'line', pts: flat([a, b]) };
}

/** Erkennt eine Form; `null`, wenn der Strich keiner Form gleicht. */
export function recognizeShape(pts: number[]): ShapeResult | null {
  const p = toPoints(pts);
  if (p.length < 4) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of p) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const w = x1 - x0;
  const h = y1 - y0;
  const diag = Math.hypot(w, h);
  if (diag < 16) return null;
  const len = pathLength(p);
  const gap = dist(p[0], p[p.length - 1]);

  if (gap > 0.2 * len) {
    // Offen: nur eine gerade Linie.
    let dev = 0;
    for (const q of p) dev = Math.max(dev, segDist(q, p[0], p[p.length - 1]));
    if (dev <= 0.06 * gap && gap >= 0.8 * len * 0.9) return { kind: 'line', pts: flat([p[0], p[p.length - 1]]) };
    return null;
  }

  // Geschlossen: Ecken zählen.
  const closed = [...p, p[0]];
  const corners = simplify(closed, 0.05 * diag).slice(0, -1);
  const cands: { err: number; res: ShapeResult }[] = [];

  if (corners.length === 3) {
    const poly = corners;
    cands.push({ err: polyError(p, poly), res: { kind: 'triangle', pts: flat([...poly, poly[0]]) } });
  } else if (corners.length === 4) {
    // Fast waagerecht/senkrecht → exaktes Rechteck, sonst Viereck durch die Ecken.
    const tilt = corners.every((c, i) => {
      const n = corners[(i + 1) % 4];
      const ang = Math.abs((Math.atan2(n[1] - c[1], n[0] - c[0]) * 180) / Math.PI) % 90;
      return ang < 14 || ang > 76;
    });
    const poly: P[] = tilt ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] : corners;
    cands.push({ err: polyError(p, poly), res: { kind: 'rect', pts: flat([...poly, poly[0]]) } });
  }

  // Ellipse (achsenparallel) – prüft den Abstand vom Rand in Einheitskreis-Koordinaten.
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = w / 2;
  const ry = h / 2;
  if (rx > 4 && ry > 4) {
    let e = 0;
    for (const [x, y] of p) e += Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1);
    e /= p.length;
    const circle = Math.abs(rx - ry) / Math.max(rx, ry) < 0.12;
    const r = (rx + ry) / 2;
    const ex = circle ? r : rx;
    const ey = circle ? r : ry;
    const ell: number[] = [];
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      ell.push(cx + ex * Math.cos(a), cy + ey * Math.sin(a), 0.5);
    }
    // Fehler in Seiten-pt vergleichbar machen (Mittel der relativen Abweichung × Radius).
    cands.push({ err: e * Math.min(rx, ry) * 1.05 + (corners.length >= 5 ? 0 : 0.03 * diag), res: { kind: 'ellipse', pts: ell } });
  }

  const best = cands.sort((a, b) => a.err - b.err)[0];
  if (!best || best.err > 0.06 * diag) return null;
  return best.res;
}
