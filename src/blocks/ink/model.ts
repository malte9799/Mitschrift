/**
 * Handschrift-Notizen: Datenmodell.
 *
 * Aufbau im TipTap-Dokument (ein Knoten je Strich, damit Sync/Yjs gleichzeitige Striche zusammenführt,
 * jeder Strich ein eigener Rückgängig-Schritt ist und Sync-Updates klein bleiben):
 *
 *   ink                       – die Handschrift (allein in einer Notiz = Handschrift-Notiz)
 *     inkPage  (Seite)        – attrs: id, template, size, orientation, color
 *       inkStroke (Strich)    – attrs: id, tool, color, width, pts (kodierte Punkte)
 *
 * Koordinaten sind Seiten-Punkte (pt, 1/72 Zoll) mit Ursprung oben links. Punkte werden als
 * quantisierte, delta-kodierte Varints in Base64 gespeichert (`encodePoints`).
 */

/* ---------------------------------------------------------------- Typen */

/** Stift-Arten. `highlighter` liegt immer unter der Tinte. */
export type InkTool = 'ball' | 'fountain' | 'brush' | 'pencil' | 'highlighter';
export const INK_TOOLS: InkTool[] = ['ball', 'fountain', 'brush', 'pencil', 'highlighter'];

/** Papier-Vorlagen. */
export type PageTemplate = 'blank' | 'ruled' | 'narrow' | 'grid' | 'dotted' | 'cornell';
export const PAGE_TEMPLATES: PageTemplate[] = ['blank', 'ruled', 'narrow', 'grid', 'dotted', 'cornell'];

/** `custom`: Maße stehen in `w`/`h` (z. B. aus einem PDF importierte Seite). */
export type PageSize = 'a4' | 'a5' | 'letter' | 'square' | 'custom';
/** Wählbare Größen (ohne `custom`). */
export const PAGE_SIZES: PageSize[] = ['a4', 'a5', 'letter', 'square'];
export type Orientation = 'portrait' | 'landscape';

export interface InkStroke {
  id: string;
  tool: InkTool;
  /** CSS-Farbe (#rrggbb). */
  color: string;
  /** Grundbreite in pt. */
  width: number;
  /** Flach: x, y, Druck (0..1), x, y, Druck, … */
  pts: number[];
  /** Exakte Form (Linie, Rechteck …): ohne Druck/Glättung zeichnen. */
  shape?: boolean;
}

export interface InkPageAttrs {
  template: PageTemplate;
  size: PageSize;
  orientation: Orientation;
  /** Papierfarbe (#rrggbb). */
  color: string;
  /** Breite/Höhe in pt – nur bei `size: 'custom'`, sonst 0. */
  w: number;
  h: number;
  /** Hintergrundbild der Seite (`file:<id>`, z. B. PDF-Seite), sonst ''. Liegt unter Linien und Tinte. */
  bg: string;
}

export interface InkPage extends InkPageAttrs {
  id: string;
  strokes: InkStroke[];
}

export interface InkDoc {
  pages: InkPage[];
}

/* ---------------------------------------------------------------- Konstanten */

export const PAPER_COLORS = ['#ffffff', '#fbf7ec', '#f4f1ea', '#eef3f8', '#1f2328'] as const;

export const DEFAULT_PAGE: InkPageAttrs = { template: 'ruled', size: 'a4', orientation: 'portrait', color: '#ffffff', w: 0, h: 0, bg: '' };

/** Seitengrößen hochkant in pt. */
const SIZES: Record<Exclude<PageSize, 'custom'>, [number, number]> = {
  a4: [595, 842],
  a5: [420, 595],
  letter: [612, 792],
  square: [700, 700],
};

export function pageDims(p: Pick<InkPageAttrs, 'size' | 'orientation'> & Partial<Pick<InkPageAttrs, 'w' | 'h'>>): { w: number; h: number } {
  if (p.size === 'custom' && p.w && p.h && p.w > 0 && p.h > 0) return { w: p.w, h: p.h };
  const [a, b] = SIZES[p.size as Exclude<PageSize, 'custom'>] ?? SIZES.a4;
  return p.orientation === 'landscape' ? { w: b, h: a } : { w: a, h: b };
}

/** Linienabstand der Vorlagen in pt. */
export const TEMPLATE_SPACING: Record<PageTemplate, number> = {
  blank: 0,
  ruled: 24,
  narrow: 18,
  grid: 18,
  dotted: 18,
  cornell: 24,
};

export const TEMPLATE_LABELS: Record<PageTemplate, string> = {
  blank: 'Leer',
  ruled: 'Liniert',
  narrow: 'Eng liniert',
  grid: 'Kariert',
  dotted: 'Gepunktet',
  cornell: 'Cornell',
};

export const SIZE_LABELS: Record<PageSize, string> = { a4: 'A4', a5: 'A5', letter: 'US Letter', square: 'Quadrat', custom: 'Eigenes Format' };

export const TOOL_LABELS: Record<InkTool, string> = {
  ball: 'Kugelschreiber',
  fountain: 'Füller',
  brush: 'Pinsel',
  pencil: 'Bleistift',
  highlighter: 'Textmarker',
};

/** Stift-Farben (Voreinstellung). */
export const PEN_COLORS = ['#1f2328', '#2456c7', '#c62828', '#1b7f3b', '#7b3fbf', '#e07b00', '#8a8f98'];
export const HIGHLIGHTER_COLORS = ['#ffe14d', '#7ee081', '#6ccff6', '#ff8fb1', '#ffb35c'];
/** Strichbreiten-Voreinstellungen in pt. */
export const PEN_WIDTHS = [1, 1.8, 3, 5];
export const HIGHLIGHTER_WIDTHS = [8, 14, 22];

/* ---------------------------------------------------------------- Erzeugen */

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function newPage(attrs: Partial<InkPageAttrs> = {}): InkPage {
  return { id: newId(), ...DEFAULT_PAGE, ...attrs, strokes: [] };
}

export function normalizePageAttrs(a: Partial<Record<keyof InkPageAttrs, unknown>> | undefined): InkPageAttrs {
  const template = PAGE_TEMPLATES.includes(a?.template as PageTemplate) ? (a!.template as PageTemplate) : DEFAULT_PAGE.template;
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);
  const w = num(a?.w);
  const h = num(a?.h);
  const custom = a?.size === 'custom' && w > 0 && h > 0 && w < 20000 && h < 20000;
  const size = custom ? 'custom' : PAGE_SIZES.includes(a?.size as PageSize) ? (a!.size as PageSize) : DEFAULT_PAGE.size;
  const bg = typeof a?.bg === 'string' && a.bg.startsWith('file:') ? a.bg : '';
  const orientation: Orientation = a?.orientation === 'landscape' ? 'landscape' : 'portrait';
  const color = typeof a?.color === 'string' && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : DEFAULT_PAGE.color;
  return { template, size, orientation, color, w: custom ? w : 0, h: custom ? h : 0, bg };
}

/* ---------------------------------------------------------------- Punkt-Kodierung */

/** Auflösung: Koordinaten auf 1/10 pt, Druck auf 1/255. */
const XY_SCALE = 10;
const P_SCALE = 255;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INDEX = (() => {
  const m = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) m[B64.charCodeAt(i)] = i;
  return m;
})();

/**
 * Punkte als kompakter String: je Wert zigzag-Varint der Differenz zum Vorgänger,
 * 6 Bit je Zeichen (URL-sicheres Base64-Alphabet, kein Padding).
 */
export function encodePoints(pts: number[]): string {
  let out = '';
  let px = 0;
  let py = 0;
  let pp = 0;
  const n = pts.length - (pts.length % 3);
  for (let i = 0; i < n; i += 3) {
    const x = Math.round(pts[i] * XY_SCALE);
    const y = Math.round(pts[i + 1] * XY_SCALE);
    const p = Math.round(Math.min(1, Math.max(0, pts[i + 2])) * P_SCALE);
    out += varint(x - px) + varint(y - py) + varint(p - pp);
    px = x;
    py = y;
    pp = p;
  }
  return out;
}

function varint(v: number): string {
  let z = v >= 0 ? v * 2 : -v * 2 - 1; // zigzag
  let s = '';
  do {
    let six = z & 31; // 5 Nutzbits + 1 Fortsetzungsbit
    z = Math.floor(z / 32);
    if (z > 0) six |= 32;
    s += B64[six];
  } while (z > 0);
  return s;
}

export function decodePoints(s: string): number[] {
  const out: number[] = [];
  if (!s) return out;
  const acc = [0, 0, 0];
  let k = 0;
  let i = 0;
  while (i < s.length) {
    let z = 0;
    let mul = 1;
    let six: number;
    do {
      const c = s.charCodeAt(i++);
      six = c < 128 ? B64_INDEX[c] : -1;
      if (six < 0) return out.slice(0, out.length - (out.length % 3));
      z += (six & 31) * mul;
      mul *= 32;
    } while (six & 32 && i < s.length);
    const v = z % 2 === 0 ? z / 2 : -(z + 1) / 2;
    acc[k] += v;
    out.push(k === 2 ? acc[k] / P_SCALE : acc[k] / XY_SCALE);
    k = (k + 1) % 3;
  }
  return out.slice(0, out.length - (out.length % 3));
}

/* ---------------------------------------------------------------- Knoten-JSON */

export interface InkStrokeJSON {
  type: 'inkStroke';
  attrs: { id: string; tool: InkTool; color: string; width: number; pts: string; shape: boolean };
}
export interface InkPageJSON {
  type: 'inkPage';
  attrs: InkPageAttrs & { id: string };
  content?: InkStrokeJSON[];
}
export interface InkJSON {
  type: 'ink';
  content: InkPageJSON[];
}

export function strokeToJSON(s: InkStroke): InkStrokeJSON {
  return { type: 'inkStroke', attrs: { id: s.id, tool: s.tool, color: s.color, width: s.width, pts: encodePoints(s.pts), shape: !!s.shape } };
}

export function strokeFromAttrs(a: Record<string, unknown>): InkStroke {
  const tool = INK_TOOLS.includes(a.tool as InkTool) ? (a.tool as InkTool) : 'ball';
  const width = typeof a.width === 'number' && a.width > 0 ? a.width : 1.8;
  return {
    id: String(a.id || ''),
    tool,
    color: typeof a.color === 'string' ? a.color : '#1f2328',
    width,
    pts: decodePoints(typeof a.pts === 'string' ? a.pts : ''),
    ...(a.shape ? { shape: true } : {}),
  };
}

export function pageToJSON(p: InkPage): InkPageJSON {
  const { id, strokes, ...attrs } = p;
  const json: InkPageJSON = { type: 'inkPage', attrs: { id, ...normalizePageAttrs(attrs) } };
  if (strokes.length) json.content = strokes.map(strokeToJSON);
  return json;
}

export function inkToJSON(doc: InkDoc): InkJSON {
  return { type: 'ink', content: (doc.pages.length ? doc.pages : [newPage()]).map(pageToJSON) };
}

type LooseNode = { attrs?: object; content?: LooseNode[] };

export function inkFromJSON(json: LooseNode): InkDoc {
  return {
    pages: (json.content ?? []).map((p) => ({
      id: String((p.attrs as { id?: string } | undefined)?.id || ''),
      ...normalizePageAttrs(p.attrs as Partial<InkPageAttrs>),
      strokes: (p.content ?? []).map((s) => strokeFromAttrs((s.attrs ?? {}) as Record<string, unknown>)),
    })),
  };
}

/* ---------------------------------------------------------------- Notiz-Erkennung */

/** Notizinhalt (TipTap-Doc als String) für eine neue Handschrift-Notiz. */
export function inkNoteContent(attrs: Partial<InkPageAttrs> = {}): string {
  return JSON.stringify({ type: 'doc', content: [inkToJSON({ pages: [newPage(attrs)] })] });
}

type DocLike = { type?: string; content?: { type?: string; content?: unknown[] }[] } | null | undefined;
const isEmptyParagraph = (n: { type?: string; content?: unknown[] }) => n.type === 'paragraph' && !n.content?.length;

/** Ist das TipTap-Doc eine Handschrift-Notiz (nur ein `ink`-Block, höchstens leere Absätze daneben)? */
export function isInkDoc(doc: DocLike): boolean {
  const blocks = (doc?.content ?? []).filter((n) => !isEmptyParagraph(n));
  return blocks.length === 1 && blocks[0].type === 'ink';
}

/** Schnelle Prüfung am gespeicherten Inhalt (ohne Parsen, wenn es sicher keine ist). */
export function isInkContent(content: string | undefined): boolean {
  if (!content || !content.includes('"ink"')) return false;
  try {
    return isInkDoc(JSON.parse(content));
  } catch {
    return false;
  }
}

/** Handschrift aus einem gespeicherten Notizinhalt (erster `ink`-Block). */
export function inkFromContent(content: string): InkDoc | null {
  try {
    const doc = JSON.parse(content) as { content?: { type?: string }[] };
    const node = doc.content?.find((n) => n.type === 'ink');
    return node ? inkFromJSON(node as LooseNode) : null;
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- Geometrie */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Begrenzungsrahmen eines Strichs (inkl. halber Breite). */
export function strokeBounds(s: InkStroke): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < s.pts.length; i += 3) {
    const x = s.pts[i];
    const y = s.pts[i + 1];
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  if (x0 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  const r = strokeReach(s) + 1;
  return { x: x0 - r, y: y0 - r, w: x1 - x0 + 2 * r, h: y1 - y0 + 2 * r };
}

/** Halbe sichtbare Breite: Pinsel und Füller werden bei vollem Druck breiter gezeichnet als ihre Grundbreite. */
export function strokeReach(s: InkStroke): number {
  return (s.width / 2) * (s.shape ? 1 : s.tool === 'brush' ? 2 : s.tool === 'fountain' ? 1.4 : 1);
}

/** Strich verschieben und skalieren (Lasso). */
export function transformStroke(s: InkStroke, m: { dx: number; dy: number; sx?: number; sy?: number; ox?: number; oy?: number }): InkStroke {
  const sx = m.sx ?? 1;
  const sy = m.sy ?? 1;
  const ox = m.ox ?? 0;
  const oy = m.oy ?? 0;
  const pts = s.pts.slice();
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = ox + (pts[i] - ox) * sx + m.dx;
    pts[i + 1] = oy + (pts[i + 1] - oy) * sy + m.dy;
  }
  const k = Math.sqrt(Math.abs(sx * sy));
  return { ...s, pts, width: k !== 1 ? Math.max(0.3, s.width * k) : s.width };
}

/** Abstand Punkt–Strecke. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** Berührt der Kreis (x, y, r) den Strich? */
export function strokeHit(s: InkStroke, x: number, y: number, r: number): boolean {
  const reach = r + strokeReach(s);
  const n = s.pts.length;
  if (n < 3) return false;
  if (n === 3) return Math.hypot(s.pts[0] - x, s.pts[1] - y) <= reach;
  for (let i = 3; i < n; i += 3) {
    if (distToSegment(x, y, s.pts[i - 3], s.pts[i - 2], s.pts[i], s.pts[i + 1]) <= reach) return true;
  }
  return false;
}

/** Punkt in Polygon (Lasso), Polygon flach x, y, x, y, … */
export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i];
    const yi = poly[i + 1];
    const xj = poly[j];
    const yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Liegt der Strich (überwiegend, ≥ 60 % der Punkte) im Lasso? */
export function strokeInLasso(s: InkStroke, poly: number[]): boolean {
  const n = s.pts.length / 3;
  if (!n || poly.length < 6) return false;
  let hit = 0;
  for (let i = 0; i < s.pts.length; i += 3) if (pointInPolygon(s.pts[i], s.pts[i + 1], poly)) hit++;
  return hit / n >= 0.6;
}

/**
 * Genaues Radieren: teilt einen Strich an den Stellen, die der Radierer (Kreis) berührt.
 * Gibt die verbleibenden Teilstücke zurück (leer = ganz weg, `null` = nicht berührt).
 */
export function eraseFromStroke(s: InkStroke, x: number, y: number, r: number): InkStroke[] | null {
  const reach = r + strokeReach(s);
  const parts: number[][] = [];
  let cur: number[] = [];
  let touched = false;
  for (let i = 0; i < s.pts.length; i += 3) {
    const inside = Math.hypot(s.pts[i] - x, s.pts[i + 1] - y) <= reach;
    if (inside) {
      touched = true;
      if (cur.length) parts.push(cur);
      cur = [];
    } else cur.push(s.pts[i], s.pts[i + 1], s.pts[i + 2]);
  }
  if (cur.length) parts.push(cur);
  if (!touched) return null;
  return parts.filter((p) => p.length >= 6).map((pts, i) => ({ ...s, id: i === 0 ? s.id : newId(), pts }));
}
