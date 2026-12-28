/** Ein Klickpunkt neben einer Fläche, die möglichst frei bleiben soll (Fensterkoordinaten). */
export interface Beside {
  x: number;
  y: number;
  avoid: { left: number; top: number; right: number; bottom: number };
}

/** So viele Pixel Abstand zum Zeiger ist es wert, die Fläche gar nicht zu verdecken. */
const COVER_COST = 400;
const GAP = 8;

/**
 * Platz für ein Menü der Größe `w`×`h`: nah am Zeiger, und dabei so wenig wie möglich über `avoid`. Verglichen werden
 * die vier Seiten der Fläche und die beiden Plätze direkt neben dem Zeiger.
 */
export function placeBeside({ x, y, avoid }: Beside, w: number, h: number, vw: number, vh: number): { left: number; top: number } {
  const fit = (v: number, size: number, max: number) => Math.max(GAP, Math.min(v, max - size - GAP));
  const spots: [number, number][] = [
    [avoid.left - GAP - w, y - 24],
    [avoid.right + GAP, y - 24],
    [x - 24, avoid.top - GAP * 2 - h],
    [x - 24, avoid.bottom + GAP * 2],
    [x + GAP * 2, y - 24],
    [x - GAP * 2 - w, y - 24],
  ];
  let best = { left: GAP, top: GAP, score: Infinity };
  for (const [sx, sy] of spots) {
    const left = fit(sx, w, vw);
    const top = fit(sy, h, vh);
    const coverW = Math.max(0, Math.min(left + w, avoid.right) - Math.max(left, avoid.left));
    const coverH = Math.max(0, Math.min(top + h, avoid.bottom) - Math.max(top, avoid.top));
    const area = Math.min(w * h, (avoid.right - avoid.left) * (avoid.bottom - avoid.top)) || 1;
    const distance = Math.hypot(Math.max(left - x, 0, x - left - w), Math.max(top - y, 0, y - top - h));
    const score = distance + (COVER_COST * coverW * coverH) / area;
    if (score < best.score) best = { left, top, score };
  }
  return { left: best.left, top: best.top };
}
