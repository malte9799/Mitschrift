import type { DebugDoc } from '../debugDocs';
import { inkToJSON, newPage, type InkPage, type InkStroke, type InkTool } from '@/blocks/ink/model';

/**
 * Handschrift: drei Seiten mit synthetischen Strichen. Eine Handschrift-Notiz erkennt man nur, wenn das Dokument
 * allein den `ink`-Knoten enthält – darum kein Textabsatz davor (siehe `isInkDoc`).
 */

/** Zykloide mit Schleifen, sieht aus wie kursive Schrift; Druck schwankt mit dem Verlauf. */
function cursive(x0: number, y0: number, loops: number, { r = 6, k = 3, step = 0.35 } = {}): number[] {
  const pts: number[] = [];
  const end = loops * 2 * Math.PI;
  for (let t = 0; t <= end; t += step) {
    pts.push(x0 + t * k - r * Math.sin(t), y0 - r * Math.cos(t), 0.45 + 0.4 * Math.abs(Math.sin(t / 2)));
  }
  return pts;
}

/** Wellenlinie mit fester Richtung, Druck pulsiert langsam. */
function wave(x0: number, y0: number, len: number, amp: number, pressure = 0.6): number[] {
  const pts: number[] = [];
  for (let x = 0; x <= len; x += 3) {
    pts.push(x0 + x, y0 + Math.sin(x / 9) * amp, pressure + 0.25 * Math.sin(x / 40));
  }
  return pts;
}

/** Gerade Strecke, gleichmäßiger Druck. */
const line = (x1: number, y1: number, x2: number, y2: number, pressure = 0.5): number[] => [x1, y1, pressure, x2, y2, pressure];

/** Geschlossene Form als Polygon (Rechteck, Dreieck) oder Ellipse. */
const polygon = (points: [number, number][]): number[] => [...points, points[0]].flatMap(([x, y]) => [x, y, 0.5]);
const ellipse = (cx: number, cy: number, rx: number, ry: number, n = 48): number[] => {
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a), 0.5);
  }
  return pts;
};

let strokeNo = 0;
const stroke = (tool: InkTool, color: string, width: number, pts: number[], shape = false): InkStroke => ({
  id: `ink-s${++strokeNo}`,
  tool,
  color,
  width,
  pts,
  ...(shape ? { shape: true } : {}),
});

// Seite 1: liniert, Stifte in mehreren Farben und Breiten, dazu ein Textmarker darunter
const writing: InkPage = {
  ...newPage({ template: 'ruled', size: 'a4', orientation: 'portrait' }),
  id: 'ink-p1',
  strokes: [
    stroke('ball', '#1f2328', 1.8, cursive(60, 120, 6)),
    stroke('fountain', '#2456c7', 3, cursive(60, 170, 6, { r: 5, k: 4 })),
    stroke('brush', '#c62828', 5, wave(60, 230, 440, 10, 0.7)),
    stroke('pencil', '#8a8f98', 1, wave(60, 290, 440, 6, 0.4)),
    stroke('highlighter', '#ffe14d', 14, line(60, 340, 300, 340, 0.5)),
  ],
};

// Seite 2: kariert mit geformten Strichen (exakte Linie, Rechteck, Ellipse, Dreieck)
const shapes: InkPage = {
  ...newPage({ template: 'grid', size: 'a4', orientation: 'portrait' }),
  id: 'ink-p2',
  strokes: [
    stroke('ball', '#1b7f3b', 2, polygon([[80, 120], [280, 120], [280, 240], [80, 240]]), true),
    stroke('fountain', '#7b3fbf', 2, ellipse(380, 180, 80, 50), true),
    stroke('ball', '#c62828', 2, line(80, 320, 460, 360, 0.5), true),
    stroke('pencil', '#e07b00', 2, polygon([[120, 480], [300, 480], [210, 380]]), true),
  ],
};

// Seite 3: gepunktet, quer, leer – zum Prüfen von Vorlage und Ausrichtung
const empty: InkPage = { ...newPage({ template: 'dotted', size: 'a4', orientation: 'landscape' }), id: 'ink-p3' };

/** Zwei der Seiten, auch für das Debug-Dokument des Blocks. */
export const inkDebugPages = [writing, shapes];

const doc: DebugDoc = {
  key: 'ink',
  title: 'Debug: Handschrift',
  version: 2,
  doc: { type: 'doc', content: [inkToJSON({ pages: [writing, shapes, empty] })] },
};
export default doc;
