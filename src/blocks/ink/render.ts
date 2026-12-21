/**
 * Handschrift zeichnen – gemeinsam für Arbeitsfläche (Canvas, Path2D) und Export (SVG).
 * Die Strichform kommt von perfect-freehand (MIT): Punkte + Druck → Umriss-Polygon.
 */
import { getStroke, type StrokeOptions } from 'perfect-freehand';
import { pageDims, TEMPLATE_SPACING, type InkPage, type InkPageAttrs, type InkStroke, type InkTool } from './model';

/** Deckkraft des Textmarkers. */
export const HIGHLIGHTER_ALPHA = 0.38;

function options(tool: InkTool, width: number, shape: boolean, last: boolean): StrokeOptions {
  if (shape) return { size: width, thinning: 0, smoothing: 0, streamline: 0, simulatePressure: false, last: true };
  switch (tool) {
    case 'highlighter':
      return { size: width, thinning: 0, smoothing: 0.6, streamline: 0.5, simulatePressure: false, start: { cap: false }, end: { cap: false }, last };
    case 'fountain':
      return { size: width * 1.4, thinning: 0.65, smoothing: 0.6, streamline: 0.45, last };
    case 'brush':
      return { size: width * 2, thinning: 0.8, smoothing: 0.7, streamline: 0.5, end: { taper: width * 6 }, last };
    case 'pencil':
      return { size: width, thinning: 0.3, smoothing: 0.4, streamline: 0.3, last };
    default:
      return { size: width, thinning: 0.15, smoothing: 0.55, streamline: 0.45, last };
  }
}

/**
 * Hatte die Eingabe echten Druck? Maus/Finger melden konstant 0,5 (gespeichert ≈ 0,502) –
 * dann simuliert perfect-freehand den Druck aus der Geschwindigkeit.
 */
function hasPressure(pts: number[]): boolean {
  for (let i = 2; i < pts.length; i += 3) if (pts[i] > 0 && Math.abs(pts[i] - 0.5) > 0.01) return true;
  return false;
}

/** Umriss-Polygon eines Strichs. `live`: Strich wird noch gezeichnet. */
export function strokeOutline(s: InkStroke, live = false): number[][] {
  const input: number[][] = [];
  for (let i = 0; i < s.pts.length; i += 3) input.push([s.pts[i], s.pts[i + 1], s.pts[i + 2]]);
  if (!input.length) return [];
  const opts = options(s.tool, s.width, !!s.shape, !live);
  if (!s.shape && s.tool !== 'highlighter') opts.simulatePressure = !hasPressure(s.pts);
  return getStroke(input, opts);
}

/** Umriss als SVG-Pfad (quadratische Kurven durch die Mittelpunkte). */
export function outlineToPath(outline: number[][]): string {
  const n = outline.length;
  if (!n) return '';
  if (n < 3) return `M${f(outline[0][0])} ${f(outline[0][1])}Z`;
  let d = `M${f(outline[0][0])} ${f(outline[0][1])}Q`;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % n];
    d += `${f(x0)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)} `;
  }
  return d + 'Z';
}

const f = (v: number) => (Math.round(v * 10) / 10).toString();

/** Exakte Form (ohne perfect-freehand) als Linienzug – für Linien/Rechtecke/Ellipsen. */
function polylinePath(pts: number[]): string {
  let d = '';
  for (let i = 0; i < pts.length; i += 3) d += `${i ? 'L' : 'M'}${f(pts[i])} ${f(pts[i + 1])}`;
  return d;
}

/** SVG-Pfad eines Strichs: `fill` (Umriss) oder `stroke` (Form-Linienzug). */
export function strokePath(s: InkStroke, live = false): { d: string; mode: 'fill' | 'stroke' } {
  if (s.shape) return { d: polylinePath(s.pts), mode: 'stroke' };
  return { d: outlineToPath(strokeOutline(s, live)), mode: 'fill' };
}

// Path2D je Strich zwischenspeichern (Striche sind unveränderlich – neue Fassung = neues Objekt).
const pathCache = new WeakMap<InkStroke, { path: Path2D; mode: 'fill' | 'stroke' }>();

/** Zeichnet einen Strich auf einen Canvas (Koordinaten = Seiten-pt; Transformation setzt der Aufrufer). */
export function drawStroke(ctx: CanvasRenderingContext2D, s: InkStroke, live = false, onDark = false) {
  let entry = live ? undefined : pathCache.get(s);
  if (!entry) {
    const p = strokePath(s, live);
    entry = { path: new Path2D(p.d), mode: p.mode };
    if (!live) pathCache.set(s, entry);
  }
  ctx.save();
  if (s.tool === 'highlighter') {
    ctx.globalAlpha = HIGHLIGHTER_ALPHA;
    // Auf dunklem Papier würde „Multiplizieren“ den Textmarker verschlucken.
    if (!onDark) ctx.globalCompositeOperation = 'multiply';
  }
  if (entry.mode === 'stroke') {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(entry.path);
  } else {
    ctx.fillStyle = s.color;
    ctx.fill(entry.path);
  }
  ctx.restore();
}

/** Textmarker zuerst (liegt unter der Tinte), dann alles andere in Zeichenreihenfolge. */
export function paintOrder(strokes: InkStroke[]): InkStroke[] {
  const hi = strokes.filter((s) => s.tool === 'highlighter');
  if (!hi.length) return strokes;
  return [...hi, ...strokes.filter((s) => s.tool !== 'highlighter')];
}

/* ---------------------------------------------------------------- Papier */

/** Linienfarbe passend zur Papierfarbe. */
export function lineColor(paper: string): string {
  return isDark(paper) ? 'rgba(255,255,255,0.16)' : 'rgba(60,90,140,0.22)';
}

export function isDark(hex: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
}

/** Linien/Punkte einer Vorlage als einfache Geometrie (für Canvas und SVG). */
export function templateLines(p: InkPageAttrs): { lines: [number, number, number, number][]; dots: [number, number][]; margin?: number } {
  const { w, h } = pageDims(p);
  const gap = TEMPLATE_SPACING[p.template];
  const lines: [number, number, number, number][] = [];
  const dots: [number, number][] = [];
  const top = 72;
  switch (p.template) {
    case 'ruled':
    case 'narrow':
      for (let y = top; y < h - gap / 2; y += gap) lines.push([0, y, w, y]);
      return { lines, dots, margin: 64 };
    case 'grid':
      for (let y = gap; y < h; y += gap) lines.push([0, y, w, y]);
      for (let x = gap; x < w; x += gap) lines.push([x, 0, x, h]);
      return { lines, dots };
    case 'dotted':
      for (let y = gap; y < h; y += gap) for (let x = gap; x < w; x += gap) dots.push([x, y]);
      return { lines, dots };
    case 'cornell': {
      const cue = Math.round(w * 0.3);
      const summary = h - Math.round(h * 0.2);
      for (let y = top; y < summary - gap / 2; y += gap) lines.push([cue, y, w, y]);
      lines.push([0, top - gap, w, top - gap]);
      lines.push([cue, top - gap, cue, summary]);
      lines.push([0, summary, w, summary]);
      return { lines, dots };
    }
    default:
      return { lines, dots };
  }
}

/** Papier (Farbe + Vorlage) auf einen Canvas zeichnen. */
export function drawPaper(ctx: CanvasRenderingContext2D, p: InkPageAttrs, bg?: CanvasImageSource | null) {
  const { w, h } = pageDims(p);
  ctx.fillStyle = p.color;
  ctx.fillRect(0, 0, w, h);
  if (bg) ctx.drawImage(bg, 0, 0, w, h);
  const t = templateLines(p);
  ctx.strokeStyle = lineColor(p.color);
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  for (const [x0, y0, x1, y1] of t.lines) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  for (const [x, y] of t.dots) {
    ctx.beginPath();
    ctx.arc(x, y, 0.9, 0, Math.PI * 2);
    ctx.fill();
  }
  if (t.margin) {
    ctx.strokeStyle = isDark(p.color) ? 'rgba(255,120,120,0.35)' : 'rgba(220,60,60,0.35)';
    ctx.beginPath();
    ctx.moveTo(t.margin, 0);
    ctx.lineTo(t.margin, h);
    ctx.stroke();
  }
}

/* ---------------------------------------------------------------- SVG (Export, Vorschau) */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/**
 * Eine Seite als eigenständiges SVG. `paper: false` lässt Papier, Hintergrund und Linien weg.
 * `bgHref`: Hintergrundbild als Data-URI (ein SVG als <img> lädt keine Blob-URLs).
 */
export function pageToSvg(page: InkPage, opts: { paper?: boolean; bgHref?: string } = {}): string {
  const { w, h } = pageDims(page);
  const parts: string[] = [];
  if (opts.paper !== false) {
    parts.push(`<rect width="${w}" height="${h}" fill="${esc(page.color)}"/>`);
    if (opts.bgHref) parts.push(`<image href="${esc(opts.bgHref)}" width="${w}" height="${h}" preserveAspectRatio="none"/>`);
    const t = templateLines(page);
    const lc = lineColor(page.color);
    if (t.lines.length) parts.push(`<path d="${t.lines.map(([a, b, c, d]) => `M${a} ${b}L${c} ${d}`).join('')}" stroke="${lc}" stroke-width="0.6" fill="none"/>`);
    if (t.dots.length) parts.push(`<g fill="${lc}">${t.dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="0.9"/>`).join('')}</g>`);
    if (t.margin) parts.push(`<path d="M${t.margin} 0L${t.margin} ${h}" stroke="rgba(220,60,60,0.35)" stroke-width="0.6"/>`);
  }
  for (const s of paintOrder(page.strokes)) {
    const p = strokePath(s);
    if (!p.d) continue;
    const hi = s.tool === 'highlighter' ? ` opacity="${HIGHLIGHTER_ALPHA}"${isDark(page.color) && !page.bg ? '' : ' style="mix-blend-mode:multiply"'}` : '';
    parts.push(
      p.mode === 'stroke'
        ? `<path d="${p.d}" fill="none" stroke="${esc(s.color)}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"${hi}/>`
        : `<path d="${p.d}" fill="${esc(s.color)}"${hi}/>`,
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${parts.join('')}</svg>`;
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
