import { pageDims, type InkPage, type InkStroke, type Orientation, type PageSize, PAGE_SIZES } from '@/blocks/ink/model';

/** Wählt zu beliebigen Maßen (pt) die nächstliegende Seitengröße samt Ausrichtung. */
export function closestPage(w: number, h: number): { size: PageSize; orientation: Orientation; w: number; h: number } {
  const orientation: Orientation = w > h ? 'landscape' : 'portrait';
  const ratio = Math.max(w, h) / Math.max(1, Math.min(w, h));
  let best: PageSize = 'a4';
  let bestD = Infinity;
  for (const size of PAGE_SIZES) {
    const d = pageDims({ size, orientation: 'portrait' });
    const dist = Math.abs(Math.log(d.h / d.w / ratio));
    if (dist < bestD) {
      bestD = dist;
      best = size;
    }
  }
  const d = pageDims({ size: best, orientation });
  return { size: best, orientation, w: d.w, h: d.h };
}

/** Skaliert Striche einheitlich (Seitenverhältnis bleibt) von einer Quellseite w×h auf die Zielseite, zentriert. */
export function fitStrokes(strokes: InkStroke[], srcW: number, srcH: number, dstW: number, dstH: number): InkStroke[] {
  const s = Math.min(dstW / srcW, dstH / srcH);
  const ox = (dstW - srcW * s) / 2;
  const oy = (dstH - srcH * s) / 2;
  return strokes.map((st) => {
    const pts = st.pts.slice();
    for (let i = 0; i + 2 < pts.length; i += 3) {
      pts[i] = ox + pts[i] * s;
      pts[i + 1] = oy + pts[i + 1] * s;
    }
    return { ...st, width: Math.max(0.3, st.width * s), pts };
  });
}

export type { InkPage };
