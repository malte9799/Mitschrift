/** Reine Geometrie für den Folien-Editor (ohne React). */
import { SLIDE_H, type Box, type SlideElement } from '../model';

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const LINE_HANDLES: Handle[] = ['w', 'e'];

export interface Geo extends Box {
  rotation: number;
}

export const rad = (deg: number) => (deg * Math.PI) / 180;
export const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Punkt `p` um `c` drehen (Grad, im Uhrzeigersinn bei nach unten wachsendem y). */
export function rotatePoint(p: { x: number; y: number }, c: { x: number; y: number }, deg: number) {
  const a = rad(deg);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

export const isLine = (el: SlideElement) => el.type === 'shape' && el.shape === 'line';

/** Trifft der Punkt (Folien-Einheiten) das – ggf. gedrehte – Element? `tol` = Zusatzabstand. */
export function hitElement(el: Geo, p: { x: number; y: number }, tol = 0): boolean {
  const local = el.rotation ? rotatePoint(p, center(el), -el.rotation) : p;
  const h = Math.max(el.h, 0);
  return local.x >= el.x - tol && local.x <= el.x + el.w + tol && local.y >= el.y - tol && local.y <= el.y + h + tol;
}

/** Umschließender Rahmen des gedrehten Elements (für Ausrichten und Auswahlrahmen). */
export function rotatedBounds(el: Geo): Box {
  if (!el.rotation) return { x: el.x, y: el.y, w: el.w, h: el.h };
  const c = center(el);
  const pts = [
    { x: el.x, y: el.y },
    { x: el.x + el.w, y: el.y },
    { x: el.x + el.w, y: el.y + el.h },
    { x: el.x, y: el.y + el.h },
  ].map((p) => rotatePoint(p, c, el.rotation));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export function intersects(a: Box, b: Box): boolean {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

export const MIN_SIZE = 24;

/**
 * Größe eines (gedrehten) Elements über einen Griff ändern. `dx`/`dy` in Folien-Einheiten (Maus-Verschiebung).
 * Die gegenüberliegende Kante/Ecke bleibt auf dem Bildschirm stehen.
 */
export function resizeGeo(orig: Geo, handle: Handle, dx: number, dy: number, opts: { keepAspect?: boolean; line?: boolean } = {}): Geo {
  // In das lokale (ungedrehte) System umrechnen.
  const d = orig.rotation ? rotatePoint({ x: dx, y: dy }, { x: 0, y: 0 }, -orig.rotation) : { x: dx, y: dy };
  let l = 0;
  let t = 0;
  let r = orig.w;
  let b = orig.h;
  if (handle.includes('w')) l += d.x;
  if (handle.includes('e')) r += d.x;
  if (handle.includes('n')) t += d.y;
  if (handle.includes('s')) b += d.y;
  const min = opts.line ? 1 : MIN_SIZE;
  if (r - l < min) {
    if (handle.includes('w')) l = r - min;
    else r = l + min;
  }
  if (!opts.line && b - t < min) {
    if (handle.includes('n')) t = b - min;
    else b = t + min;
  }
  if (opts.keepAspect && orig.w > 0 && orig.h > 0 && !opts.line) {
    const ratio = orig.w / orig.h;
    const corner = handle.length === 2;
    let w = r - l;
    let h = b - t;
    if (corner) {
      // Die größere relative Änderung bestimmt.
      if (Math.abs(w / orig.w - 1) >= Math.abs(h / orig.h - 1)) h = w / ratio;
      else w = h * ratio;
    } else if (handle === 'e' || handle === 'w') h = w / ratio;
    else w = h * ratio;
    if (handle.includes('w')) l = r - w;
    else if (handle.includes('e')) r = l + w;
    else {
      const m = (l + r) / 2;
      l = m - w / 2;
      r = m + w / 2;
    }
    if (handle.includes('n')) t = b - h;
    else if (handle.includes('s')) b = t + h;
    else {
      const m = (t + b) / 2;
      t = m - h / 2;
      b = m + h / 2;
    }
  }
  const w = r - l;
  const h = opts.line ? 0 : b - t;
  // Mittelpunktverschiebung (lokal) → Welt
  const cLocal = { x: (l + r) / 2 - orig.w / 2, y: (t + b) / 2 - orig.h / 2 };
  const cShift = orig.rotation ? rotatePoint(cLocal, { x: 0, y: 0 }, orig.rotation) : cLocal;
  const c0 = center(orig);
  const cx = c0.x + cShift.x;
  const cy = c0.y + cShift.y;
  return { x: cx - w / 2, y: cy - (opts.line ? 0 : h / 2), w, h, rotation: orig.rotation };
}

/** Mehrere Elemente proportional in einen neuen Rahmen skalieren. */
export function scaleInto(els: Geo[], from: Box, to: Box): Geo[] {
  const sx = from.w ? to.w / from.w : 1;
  const sy = from.h ? to.h / from.h : 1;
  return els.map((e) => {
    // Quer stehende Elemente (um 90° gedreht): Ihre Breite läuft senkrecht, also die Faktoren tauschen.
    const a = (((e.rotation ?? 0) % 180) + 180) % 180;
    const across = a > 45 && a < 135;
    const w = e.w * (across ? sy : sx);
    const h = e.h * (across ? sx : sy);
    return { ...e, x: to.x + (e.x + e.w / 2 - from.x) * sx - w / 2, y: to.y + (e.y + e.h / 2 - from.y) * sy - h / 2, w, h };
  });
}

/** Rahmen des Auswahlrechtecks aus zwei Punkten. */
export function rectOf(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export type AlignKind = 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom';

/** Ausrichten: liefert die neue Position je Element-ID. `target` = Rahmen, an dem ausgerichtet wird. */
export function alignGeos(items: { id: string; geo: Geo }[], kind: AlignKind, target: Box): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  for (const { id, geo } of items) {
    const rb = rotatedBounds(geo);
    let dx = 0;
    let dy = 0;
    if (kind === 'left') dx = target.x - rb.x;
    if (kind === 'right') dx = target.x + target.w - (rb.x + rb.w);
    if (kind === 'centerH') dx = target.x + target.w / 2 - (rb.x + rb.w / 2);
    if (kind === 'top') dy = target.y - rb.y;
    if (kind === 'bottom') dy = target.y + target.h - (rb.y + rb.h);
    if (kind === 'centerV') dy = target.y + target.h / 2 - (rb.y + rb.h / 2);
    out.set(id, { x: geo.x + dx, y: geo.y + dy });
  }
  return out;
}

/** Gleichmäßig verteilen (mind. 3 Elemente): gleiche Abstände zwischen den Rahmen. */
export function distributeGeos(items: { id: string; geo: Geo }[], axis: 'h' | 'v'): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (items.length < 3) return out;
  const key = axis === 'h' ? 'x' : 'y';
  const size = axis === 'h' ? 'w' : 'h';
  const sorted = items.map((i) => ({ ...i, rb: rotatedBounds(i.geo) })).sort((a, b) => a.rb[key] - b.rb[key]);
  const first = sorted[0].rb[key];
  const last = sorted[sorted.length - 1].rb[key] + sorted[sorted.length - 1].rb[size];
  const total = sorted.reduce((s, i) => s + i.rb[size], 0);
  const gap = (last - first - total) / (sorted.length - 1);
  let pos = first;
  for (const i of sorted) {
    const delta = pos - i.rb[key];
    out.set(i.id, { x: i.geo.x + (axis === 'h' ? delta : 0), y: i.geo.y + (axis === 'v' ? delta : 0) });
    pos += i.rb[size] + gap;
  }
  return out;
}

export const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
export const round1 = (n: number) => Math.round(n * 10) / 10;
export const SLIDE_HEIGHT = SLIDE_H;
