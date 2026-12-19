/**
 * Gemeinsamer, veränderlicher Zustand je Seite (außerhalb von React, damit Zeigerbewegungen keine Renders auslösen).
 * Die Eingabe schreibt in `scene`/`view`, die Seitenansicht malt daraus Overlay- und Tinten-Canvas.
 */
import { drawStroke } from '../render';
import { strokeBounds, type Box, type InkPage, type InkStroke } from '../model';

export interface SelectionDrag {
  dx: number;
  dy: number;
  /** Gleichmäßiger Maßstab um (ox, oy). */
  s: number;
  ox: number;
  oy: number;
}

export interface Scene {
  /** Strich, der gerade gezeichnet wird. */
  live: InkStroke | null;
  /** Gerade abgeschlossener Strich, bleibt sichtbar, bis der Tinten-Canvas ihn enthält. */
  pending: InkStroke | null;
  lasso: number[] | null;
  selection: { ids: string[]; box: Box | null; drag: SelectionDrag | null } | null;
  cursor: { x: number; y: number; r: number } | null;
  laser: { x: number; y: number; t: number }[];
}

/** Abweichende Ansicht des Tinten-Canvas während einer Geste (Radieren, Lasso-Ziehen). */
export interface InkView {
  hidden: Set<string>;
  extra: InkStroke[];
}

export interface PageCtl {
  id: string;
  el: HTMLElement;
  page: InkPage;
  scene: Scene;
  view: InkView | null;
  /** Pixel je pt der Anzeige (CSS). */
  cssScale(): number;
  invalidate(): void;
  invalidateInk(): void;
}

export const emptyScene = (): Scene => ({ live: null, pending: null, lasso: null, selection: null, cursor: null, laser: [] });

export type Registry = Map<string, PageCtl>;

/** Begrenzungsrahmen mehrerer Striche (mit kleinem Rand). */
export function unionBounds(strokes: InkStroke[], pad = 4): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of strokes) {
    if (s.pts.length < 3) continue;
    const b = strokeBounds(s);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return x0 === Infinity ? null : { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

export const LASER_MS = 1100;

/** Overlay malen: Auswahl, Live-Strich, Lasso, Radierer-Zeiger, Laser. Gibt `true` zurück, solange der Laser noch leuchtet. */
export function paintOverlay(ctx: CanvasRenderingContext2D, ctl: PageCtl, k: number, now: number): boolean {
  const sc = ctl.scene;
  const px = 1 / ctl.cssScale(); // 1 CSS-Pixel in pt
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);

  const sel = sc.selection;
  if (sel) {
    if (sel.drag && sel.ids.length) {
      const d = sel.drag;
      ctx.save();
      ctx.translate(d.dx, d.dy);
      ctx.translate(d.ox, d.oy);
      ctx.scale(d.s, d.s);
      ctx.translate(-d.ox, -d.oy);
      const ids = new Set(sel.ids);
      for (const s of ctl.page.strokes) if (ids.has(s.id)) drawStroke(ctx, s);
      ctx.restore();
    }
    if (sel.box) {
      const b = sel.drag ? dragBox(sel.box, sel.drag) : sel.box;
      ctx.save();
      ctx.lineWidth = 1.2 * px;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.strokeStyle = '#5b5bd6';
      ctx.fillStyle = 'rgba(91,91,214,0.06)';
      ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#fff';
      const r = 6 * px;
      for (const [hx, hy] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) {
        ctx.beginPath();
        ctx.arc(hx, hy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  const live = sc.live ?? sc.pending;
  if (live) drawStroke(ctx, live, !!sc.live);

  if (sc.lasso && sc.lasso.length >= 4) {
    ctx.save();
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([6 * px, 4 * px]);
    ctx.strokeStyle = '#5b5bd6';
    ctx.fillStyle = 'rgba(91,91,214,0.08)';
    ctx.beginPath();
    ctx.moveTo(sc.lasso[0], sc.lasso[1]);
    for (let i = 2; i < sc.lasso.length; i += 2) ctx.lineTo(sc.lasso[i], sc.lasso[i + 1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (sc.cursor) {
    ctx.save();
    ctx.lineWidth = 1.2 * px;
    ctx.strokeStyle = 'rgba(40,40,50,0.7)';
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.arc(sc.cursor.x, sc.cursor.y, Math.max(sc.cursor.r, 2 * px), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  let alive = false;
  if (sc.laser.length) {
    sc.laser = sc.laser.filter((p) => now - p.t < LASER_MS);
    const tr = sc.laser;
    alive = tr.length > 0;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < tr.length; i++) {
      const a = 1 - (now - tr[i].t) / LASER_MS;
      ctx.strokeStyle = `rgba(255,40,40,${Math.max(0, a).toFixed(3)})`;
      ctx.lineWidth = (2 + 3 * a) * px;
      ctx.beginPath();
      ctx.moveTo(tr[i - 1].x, tr[i - 1].y);
      ctx.lineTo(tr[i].x, tr[i].y);
      ctx.stroke();
    }
    const head = tr[tr.length - 1];
    if (head) {
      const a = 1 - (now - head.t) / LASER_MS;
      ctx.fillStyle = `rgba(255,50,50,${Math.max(0, a).toFixed(3)})`;
      ctx.shadowColor = 'rgba(255,0,0,0.8)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 5 * px, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  return alive;
}

export function dragBox(b: Box, d: SelectionDrag): Box {
  return { x: d.ox + (b.x - d.ox) * d.s + d.dx, y: d.oy + (b.y - d.oy) * d.s + d.dy, w: b.w * d.s, h: b.h * d.s };
}
