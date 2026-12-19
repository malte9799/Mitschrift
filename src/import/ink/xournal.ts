import { gunzipSync } from 'fflate';
import { newId, type InkDoc, type InkPage, type InkStroke, type PageTemplate } from '@/blocks/ink/model';
import { closestPage, fitStrokes } from './fit';
import { kids, parseXml, type XmlNode } from './xml';

export interface InkImport {
  doc: InkDoc;
  title: string;
  skipped: { images: number; texts: number; backgrounds: number; traces: number };
}

const NAMED: Record<string, string> = {
  black: '#000000', blue: '#3333cc', red: '#ff0000', green: '#008000', gray: '#808080', grey: '#808080',
  lightblue: '#00c0ff', lightgreen: '#00ff00', magenta: '#ff00ff', orange: '#ff8000', yellow: '#ffff00', white: '#ffffff',
};

/** `#rrggbbaa`/`#rrggbb`/Name → `#rrggbb` (Alpha entfällt). */
export function xColor(c: string | undefined, fallback: string): string {
  const v = (c ?? '').trim().toLowerCase();
  if (NAMED[v]) return NAMED[v];
  if (/^#[0-9a-f]{8}$/.test(v)) return v.slice(0, 7);
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  return fallback;
}

const PAPER: Record<string, string> = { white: '#ffffff', yellow: '#ffff80', pink: '#ffc0d4', orange: '#ffc080', blue: '#a0e8ff', green: '#80ffc0' };

const STYLE_TEMPLATE: Record<string, PageTemplate> = { lined: 'ruled', ruled: 'ruled', graph: 'grid', dotted: 'dotted', plain: 'blank' };

const nums = (s: string) => s.trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));

/** Entpackt gzip, falls nötig; reiner XML-Text bleibt unverändert. */
export function readXournalText(bytes: Uint8Array): string {
  const gz = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  return new TextDecoder().decode(gz ? gunzipSync(bytes) : bytes);
}

export function parseXournal(bytes: Uint8Array, fileName = ''): InkImport {
  const root = parseXml(readXournalText(bytes));
  if (root.name !== 'xournal') throw new Error('Keine Xournal-Datei.');
  const skipped = { images: 0, texts: 0, backgrounds: 0, traces: 0 };
  const pages: InkPage[] = [];

  for (const pg of kids(root, 'page')) {
    const w = Number(pg.attrs.width) || 595;
    const h = Number(pg.attrs.height) || 842;
    const bg = kids(pg, 'background')[0];
    let template: PageTemplate = 'blank';
    let color = '#ffffff';
    if (bg) {
      if (bg.attrs.type === 'pdf' || bg.attrs.type === 'pixmap') skipped.backgrounds++;
      else {
        template = STYLE_TEMPLATE[bg.attrs.style ?? 'plain'] ?? 'blank';
        // Papierfarben heißen wie die Stiftfarben, sind aber blass.
        const name = (bg.attrs.color ?? '').trim().toLowerCase();
        color = PAPER[name] ?? xColor(bg.attrs.color, '#ffffff');
      }
    }
    const strokes: InkStroke[] = [];
    for (const layer of kids(pg, 'layer')) readLayer(layer, strokes, skipped);
    const dst = closestPage(w, h);
    // Passt eine Standardgröße (±2 pt), wird sie übernommen; sonst bleibt das Originalformat (eigenes Format).
    const exact = Math.abs(dst.w - w) <= 2 && Math.abs(dst.h - h) <= 2;
    pages.push({
      id: newId(),
      template,
      size: exact ? dst.size : 'custom',
      orientation: exact ? dst.orientation : w > h ? 'landscape' : 'portrait',
      color,
      w: exact ? 0 : w,
      h: exact ? 0 : h,
      bg: '',
      strokes: exact ? fitStrokes(strokes, w, h, dst.w, dst.h) : strokes,
    });
  }
  if (!pages.length) throw new Error('Die Datei enthält keine Seiten.');
  return { doc: { pages }, title: titleFrom(fileName, 'Xournal'), skipped };
}

function readLayer(layer: XmlNode, out: InkStroke[], skipped: InkImport['skipped']) {
  for (const n of layer.children) {
    if (n.name === 'image' || n.name === 'teximage') skipped.images++;
    else if (n.name === 'text') skipped.texts++;
    else if (n.name === 'stroke') {
      const tool = n.attrs.tool ?? 'pen';
      if (tool === 'eraser') continue;
      const xy = nums(n.text);
      const count = Math.floor(xy.length / 2);
      if (count < 1) continue;
      const widths = nums(n.attrs.width ?? '');
      const base = widths[0] || 1.4;
      const per = widths.length > 1 ? widths : null; // Breite je Punkt (Xournal++)
      const maxW = per ? Math.max(...per, 1e-6) : 1;
      const pts: number[] = [];
      for (let i = 0; i < count; i++) {
        let pr = 0.5;
        if (per) pr = Math.min(1, Math.max(0.05, per[Math.min(i, per.length - 1)] / maxW));
        pts.push(xy[i * 2], xy[i * 2 + 1], pr);
      }
      const hl = tool === 'highlighter';
      out.push({ id: newId(), tool: hl ? 'highlighter' : 'ball', color: xColor(n.attrs.color, '#000000'), width: base, pts });
    }
  }
}

export function titleFrom(fileName: string, fallback: string): string {
  const t = fileName.replace(/\.[^.]+$/, '').trim();
  return t || fallback;
}
