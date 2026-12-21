/** Lasso-Auswahl: Hit-Tests, Zwischenablage, Aktionen auf der Auswahl. */
import { newId, type Box, type InkStroke } from '../model';

export type HandleId = 'nw' | 'ne' | 'se' | 'sw';

export function handlePoints(b: Box): Record<HandleId, [number, number]> {
  return { nw: [b.x, b.y], ne: [b.x + b.w, b.y], se: [b.x + b.w, b.y + b.h], sw: [b.x, b.y + b.h] };
}

const OPPOSITE: Record<HandleId, HandleId> = { nw: 'se', ne: 'sw', se: 'nw', sw: 'ne' };

/** Welcher Eckgriff liegt unter (x, y)? `tol` in pt. */
export function hitHandle(b: Box, x: number, y: number, tol: number): { id: HandleId; anchor: [number, number]; at: [number, number] } | null {
  const pts = handlePoints(b);
  for (const id of ['se', 'ne', 'sw', 'nw'] as HandleId[]) {
    const [hx, hy] = pts[id];
    if (Math.hypot(x - hx, y - hy) <= tol) return { id, anchor: pts[OPPOSITE[id]], at: [hx, hy] };
  }
  return null;
}

export const inBox = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/** Zwischenablage im Speicher (gilt seitenübergreifend, nicht über App-Neustarts). */
let clip: InkStroke[] = [];
const subs = new Set<() => void>();
export const clipboard = {
  get: () => clip,
  set(strokes: InkStroke[]) {
    clip = strokes;
    subs.forEach((f) => f());
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};

/** Kopien mit neuen IDs, verschoben um (dx, dy). */
export function cloneStrokes(strokes: InkStroke[], dx: number, dy: number): InkStroke[] {
  return strokes.map((s) => {
    const pts = s.pts.slice();
    for (let i = 0; i < pts.length; i += 3) {
      pts[i] += dx;
      pts[i + 1] += dy;
    }
    return { ...s, id: newId(), pts };
  });
}
