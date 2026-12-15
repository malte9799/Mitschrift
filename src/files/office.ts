import { unzipSync, strFromU8 } from 'fflate';

/**
 * Vorschau für Dateien, die der Browser nicht selbst anzeigen kann: Excel, Word, PowerPoint und ZIP.
 * Office-Dateien sind ZIP-Archive mit XML; wir lesen nur, was für eine Vorschau nötig ist – kein Layout, nur Inhalt.
 */

export const MAX_ROWS = 200;
export const MAX_COLS = 26;
const MAX_BLOCKS = 600;

export interface SheetData {
  name: string;
  rows: string[][];
  /** Es gibt mehr Zeilen/Spalten, als die Vorschau zeigt. */
  truncated: boolean;
}

export type DocBlock = { kind: 'h1' | 'h2' | 'h3' | 'p' | 'li' | 'row'; text: string };
export interface SlideData {
  n: number;
  lines: string[];
}
export interface ZipEntry {
  name: string;
  size: number;
}

async function bytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function xml(files: Record<string, Uint8Array>, path: string): Document | null {
  const raw = files[path];
  return raw ? new DOMParser().parseFromString(strFromU8(raw), 'application/xml') : null;
}

/** Alle Nachfahren mit diesem lokalen Namen – Namensräume (w:, a:, x:) spielen keine Rolle. */
const all = (root: ParentNode, local: string) => Array.from((root as Element).getElementsByTagNameNS('*', local));
const attr = (el: Element, local: string) => el.getAttribute(local) ?? Array.from(el.attributes).find((a) => a.localName === local)?.value ?? null;

// ---------- CSV ----------

export function parseCsv(text: string): SheetData {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [';', '\t', ','].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const truncated = rows.length > MAX_ROWS || rows.some((r) => r.length > MAX_COLS);
  return { name: 'Tabelle', rows: rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS)), truncated };
}

// ---------- Excel (.xlsx / .xlsm) ----------

const colIndex = (ref: string) => {
  let n = 0;
  for (const ch of ref.replace(/[^A-Z]/gi, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};

export async function parseXlsx(blob: Blob): Promise<SheetData[]> {
  const files = unzipSync(await bytes(blob), { filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) });
  const wb = xml(files, 'xl/workbook.xml');
  if (!wb) throw new Error('Keine Excel-Datei');
  const rels = xml(files, 'xl/_rels/workbook.xml.rels');
  const target = new Map<string, string>();
  if (rels) for (const r of all(rels, 'Relationship')) target.set(attr(r, 'Id') ?? '', (attr(r, 'Target') ?? '').replace(/^\/?(xl\/)?/, 'xl/'));

  const shared: string[] = [];
  const sst = xml(files, 'xl/sharedStrings.xml');
  if (sst) for (const si of all(sst, 'si')) shared.push(all(si, 't').map((t) => t.textContent ?? '').join(''));

  const sheets: SheetData[] = [];
  for (const s of all(wb, 'sheet')) {
    const path = target.get(attr(s, 'id') ?? '') ?? '';
    const doc = xml(files, path);
    if (!doc) continue;
    const rows: string[][] = [];
    let truncated = false;
    for (const r of all(doc, 'row')) {
      const ri = (parseInt(attr(r, 'r') ?? '', 10) || rows.length + 1) - 1;
      if (ri >= MAX_ROWS) {
        truncated = true;
        break;
      }
      const line = (rows[ri] ??= []);
      for (const c of all(r, 'c')) {
        const ci = colIndex(attr(c, 'r') ?? '');
        if (ci >= MAX_COLS) {
          truncated = true;
          continue;
        }
        const t = attr(c, 't');
        const v = all(c, 'v')[0]?.textContent ?? '';
        line[ci] = t === 's' ? (shared[parseInt(v, 10)] ?? '') : t === 'inlineStr' ? all(c, 't').map((x) => x.textContent ?? '').join('') : t === 'b' ? (v === '1' ? 'WAHR' : 'FALSCH') : v;
      }
    }
    const width = Math.min(MAX_COLS, Math.max(0, ...rows.map((r) => r?.length ?? 0)));
    sheets.push({ name: attr(s, 'name') ?? `Blatt ${sheets.length + 1}`, rows: Array.from({ length: rows.length }, (_, i) => Array.from({ length: width }, (_, j) => rows[i]?.[j] ?? '')), truncated });
  }
  return sheets;
}

// ---------- Word (.docx) ----------

export async function parseDocx(blob: Blob): Promise<DocBlock[]> {
  const files = unzipSync(await bytes(blob), { filter: (f) => f.name === 'word/document.xml' });
  const doc = xml(files, 'word/document.xml');
  if (!doc) throw new Error('Keine Word-Datei');
  const out: DocBlock[] = [];
  const textOf = (p: Element) =>
    all(p, 'r')
      .flatMap((r) => Array.from(r.children))
      .map((n) => (n.localName === 't' ? (n.textContent ?? '') : n.localName === 'tab' ? '\t' : n.localName === 'br' ? '\n' : ''))
      .join('');
  const body = all(doc, 'body')[0];
  for (const el of Array.from(body?.children ?? [])) {
    if (out.length >= MAX_BLOCKS) break;
    if (el.localName === 'p') {
      const text = textOf(el).trim();
      if (!text) continue;
      const style = attr(all(el, 'pStyle')[0] ?? el, 'val') ?? '';
      const heading = /^(heading|berschrift|titel|title)\s*(\d)?/i.exec(style);
      if (heading) out.push({ kind: heading[2] === '2' ? 'h2' : heading[2] === '3' ? 'h3' : 'h1', text });
      else out.push({ kind: all(el, 'numPr').length ? 'li' : 'p', text });
    } else if (el.localName === 'tbl') {
      for (const tr of all(el, 'tr')) {
        const cells = all(tr, 'tc').map((tc) => all(tc, 'p').map((p) => textOf(p).trim()).filter(Boolean).join(' '));
        if (cells.some(Boolean)) out.push({ kind: 'row', text: cells.join('\u0000') });
      }
    }
  }
  return out;
}

// ---------- PowerPoint (.pptx) ----------

export async function parsePptx(blob: Blob): Promise<SlideData[]> {
  const files = unzipSync(await bytes(blob), { filter: (f) => /^ppt\/slides\/slide\d+\.xml$/.test(f.name) });
  const names = Object.keys(files).sort((a, b) => parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10));
  return names.map((name, i) => {
    const doc = xml(files, name)!;
    const lines = all(doc, 'p')
      .map((p) => all(p, 't').map((t) => t.textContent ?? '').join(''))
      .map((l) => l.trim())
      .filter(Boolean);
    return { n: i + 1, lines };
  });
}

// ---------- ZIP ----------

export async function listZip(blob: Blob): Promise<ZipEntry[]> {
  const out: ZipEntry[] = [];
  unzipSync(await bytes(blob), {
    filter: (f) => {
      if (out.length < 500 && !f.name.endsWith('/')) out.push({ name: f.name, size: f.originalSize });
      return false;
    },
  });
  return out;
}
