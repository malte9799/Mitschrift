import { newId, pageDims, type InkPage, type InkStroke } from '@/blocks/ink/model';
import { fitStrokes } from './fit';
import { kids, parseXml, type XmlNode } from './xml';
import { titleFrom, xColor, type InkImport } from './xournal';

interface Brush { color: string; width: number }

function walk(n: XmlNode, f: (n: XmlNode) => void) {
  f(n);
  for (const c of n.children) walk(c, f);
}

/** Zerlegt einen Trace in Punkte; null, wenn Differenz-Kodierung (' oder ") oder Unlesbares vorkommt. */
function readTrace(text: string): number[][] | null {
  if (/['"]/.test(text)) return null;
  const rows: number[][] = [];
  for (const raw of text.split(',')) {
    const r = raw.trim();
    if (!r) continue;
    // Werte wie "*" oder "?" (fehlend) werden nicht unterstützt.
    const v = r.split(/\s+/).map(Number);
    if (v.some((x) => !Number.isFinite(x)) || v.length < 2) return null;
    rows.push(v);
  }
  return rows;
}

export function parseInkml(bytes: Uint8Array, fileName = ''): InkImport {
  const root = parseXml(new TextDecoder().decode(bytes));
  if (root.name !== 'ink') throw new Error('Keine InkML-Datei.');
  const skipped = { images: 0, texts: 0, backgrounds: 0, traces: 0 };

  let channels: string[] = [];
  const brushes = new Map<string, Brush>();
  walk(root, (n) => {
    if (n.name === 'traceFormat' && !channels.length) channels = kids(n, 'channel').map((c) => (c.attrs.name ?? '').toUpperCase());
    if (n.name === 'brush') {
      const b: Brush = { color: '#000000', width: 1.4 };
      for (const p of kids(n, 'brushProperty')) {
        if (p.attrs.name === 'color') b.color = xColor(p.attrs.value, '#000000');
        if (p.attrs.name === 'width') b.width = Number(p.attrs.value) || b.width;
      }
      if (n.attrs.id) brushes.set(n.attrs.id, b);
    }
  });
  const xi = Math.max(0, channels.indexOf('X'));
  const yi = channels.indexOf('Y') >= 0 ? channels.indexOf('Y') : 1;
  const fi = channels.indexOf('F');

  const raw: { pts: number[][]; brush?: Brush }[] = [];
  walk(root, (n) => {
    // „penUp“ ist die Bewegung zwischen den Strichen, keine Tinte.
    if (n.name !== 'trace' || n.attrs.type === 'penUp') return;
    const rows = readTrace(n.text);
    if (!rows || !rows.length) {
      skipped.traces++;
      return;
    }
    raw.push({ pts: rows.filter((r) => Number.isFinite(r[xi]) && Number.isFinite(r[yi])), brush: n.attrs.brushRef ? brushes.get(n.attrs.brushRef.replace(/^#/, '')) : undefined });
  });
  if (!raw.length) throw new Error('Die Datei enthält keine lesbaren Striche.');

  let maxF = 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const t of raw)
    for (const r of t.pts) {
      minX = Math.min(minX, r[xi]); maxX = Math.max(maxX, r[xi]);
      minY = Math.min(minY, r[yi]); maxY = Math.max(maxY, r[yi]);
      if (fi >= 0 && r[fi] !== undefined) maxF = Math.max(maxF, r[fi]);
    }

  // Eine A4-Seite mit Rand; Quellfläche = Grenzen der Striche (mindestens 1×1).
  const { w: pw, h: ph } = pageDims({ size: 'a4', orientation: 'portrait' });
  const margin = 36;
  const srcW = Math.max(1, maxX - minX);
  const srcH = Math.max(1, maxY - minY);
  const strokes: InkStroke[] = raw.map((t) => {
    const pts: number[] = [];
    for (const r of t.pts) {
      const f = fi >= 0 && r[fi] !== undefined && maxF > 0 ? Math.min(1, Math.max(0.05, r[fi] / maxF)) : 0.5;
      pts.push(r[xi] - minX, r[yi] - minY, f);
    }
    return { id: newId(), tool: 'ball', color: t.brush?.color ?? '#000000', width: t.brush?.width ?? 1.4, pts };
  });
  // Strichbreiten sind in InkML oft Geräteeinheiten: nach dem Skalieren auf ein sinnvolles Maß begrenzen.
  const fitted = fitStrokes(strokes, srcW, srcH, pw - 2 * margin, ph - 2 * margin);
  for (let i = 0; i < fitted.length; i++) {
    const s = fitted[i];
    s.width = raw[i].brush ? Math.min(6, Math.max(0.8, s.width)) : 1.6;
    for (let k = 0; k < s.pts.length; k += 3) {
      s.pts[k] += margin;
      s.pts[k + 1] += margin;
    }
  }
  const page: InkPage = { id: newId(), template: 'blank', size: 'a4', orientation: 'portrait', color: '#ffffff', w: 0, h: 0, bg: '', strokes: fitted };
  return { doc: { pages: [page] }, title: titleFrom(fileName, 'InkML'), skipped };
}
