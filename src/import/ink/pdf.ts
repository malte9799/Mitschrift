/**
 * PDF → Handschrift: jede PDF-Seite wird als Bild (JPEG) lokal abgelegt und ist Seitenhintergrund;
 * Tinten-Anmerkungen (Ink) werden zu echten Strichen. pdf.js wird erst beim Import geladen.
 */
import { storage } from '@/storage';
import { newId, type InkDoc, type InkPage, type InkStroke } from '@/blocks/ink/model';
import { titleFrom } from './xournal';

export interface PdfImport {
  doc: InkDoc;
  title: string;
  skipped: { annotations: number };
}

export interface PdfImportOptions {
  onProgress?: (done: number, total: number) => void;
  /** Wird mit der Seitenzahl gefragt, bevor gerendert wird; `false` bricht ab (`PdfCancelled`). */
  confirmPages?: (pages: number) => Promise<boolean>;
  /** Lange Seite in Pixeln (Standard 2000). */
  longSide?: number;
}

const DEFAULT_INK = '#1f2328';
const MAX_PIXELS = 6_000_000;

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** PDF-Farbe (RGB 0..255) → `#rrggbb`; ohne gültige Farbe die Standard-Tintenfarbe. */
export function pdfColor(c: ArrayLike<number> | null | undefined): string {
  if (!c || c.length < 3) return DEFAULT_INK;
  const [r, g, b] = [c[0], c[1], c[2]];
  if (![r, g, b].every(Number.isFinite)) return DEFAULT_INK;
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/** Strichbreite einer Anmerkung in pt. */
export function pdfWidth(a: { borderStyle?: { width?: number } | null }): number {
  const w = a.borderStyle?.width;
  return typeof w === 'number' && w > 0 ? w : 1.5;
}

type Pt = { x: number; y: number };
type ToViewport = (x: number, y: number) => number[];

/** Ink-Anmerkung → Striche (Punkte in Seiten-pt, Druck 0,5). */
export function inkAnnotationStrokes(a: { color?: ArrayLike<number> | null; borderStyle?: { width?: number } | null; inkLists?: (ArrayLike<number> | Pt[])[] }, toViewport: ToViewport): InkStroke[] {
  const color = pdfColor(a.color);
  const width = pdfWidth(a);
  const out: InkStroke[] = [];
  for (const list of a.inkLists ?? []) {
    const pts: number[] = [];
    // pdf.js liefert je Strich flache Zahlen [x, y, x, y, …], ältere Fassungen Punkte {x, y}.
    const flat = typeof list[0] === 'number' ? (list as ArrayLike<number>) : (list as Pt[]).flatMap((p) => [p.x, p.y]);
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const [x, y] = toViewport(flat[i], flat[i + 1]);
      if (Number.isFinite(x) && Number.isFinite(y)) pts.push(x, y, 0.5);
    }
    if (pts.length >= 3) out.push({ id: newId(), tool: 'ball', color, width, pts });
  }
  return out;
}

export const isInkAnnotation = (a: { annotationType?: number; subtype?: string }) => a.annotationType === 15 || a.subtype === 'Ink';

/** Seitenattribute einer importierten PDF-Seite. */
export function pdfPageAttrs(w: number, h: number, bg: string): Omit<InkPage, 'id' | 'strokes'> {
  return {
    template: 'blank',
    size: 'custom',
    orientation: w > h ? 'landscape' : 'portrait',
    color: '#ffffff',
    w: Math.round(w * 100) / 100,
    h: Math.round(h * 100) / 100,
    bg,
  };
}

/** Render-Maßstab: lange Seite ≈ `longSide` Pixel, Gesamtpixel begrenzt. */
export function renderScale(w: number, h: number, longSide = 2000): number {
  const byLong = longSide / Math.max(w, h, 1);
  const byArea = Math.sqrt(MAX_PIXELS / Math.max(w * h, 1));
  return Math.max(0.1, Math.min(byLong, byArea));
}

export class PdfCancelled extends Error {
  constructor() {
    super('Abgebrochen.');
  }
}

/** Ab so vielen Seiten fragt der Import nach, vor so vielen zeigt er einen Fortschritt. */
export const PDF_CONFIRM_PAGES = 200;
export const PDF_PROGRESS_PAGES = 15;

export const PDF_IMPORT_ACCEPT = '.pdf,application/pdf';

/** Liest ein PDF; Seitenbilder werden mit `storage.putFile` abgelegt. */
export async function importPdf(file: File, opts: PdfImportOptions = {}): Promise<PdfImport> {
  const { pdfjs } = await import('./pdfjs');
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name;
    throw new Error(name === 'PasswordException' ? 'Das PDF ist passwortgeschützt.' : 'Das PDF ist nicht lesbar.');
  }
  if (opts.confirmPages && !(await opts.confirmPages(pdf.numPages))) {
    void task.destroy();
    throw new PdfCancelled();
  }
  const title = titleFrom(file.name, 'PDF');
  const skipped = { annotations: 0 };
  const pages: InkPage[] = [];
  const canvas = document.createElement('canvas');
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      opts.onProgress?.(n - 1, pdf.numPages);
      const page = await pdf.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const strokes: InkStroke[] = [];
      let otherAnnotations = 0;
      let hasInk = false;
      try {
        for (const a of await page.getAnnotations()) {
          if (isInkAnnotation(a)) {
            const ink = inkAnnotationStrokes(a, (x, y) => base.convertToViewportPoint(x, y));
            // Nur dann die Anmerkungen aus dem Bild lassen, wenn die Tinte wirklich als Striche ankommt.
            if (ink.length) hasInk = true;
            strokes.push(...ink);
          } else if (a.subtype !== 'Link' && a.subtype !== 'Popup') otherAnnotations++;
        }
      } catch {
        // Anmerkungen nicht lesbar: Seite trotzdem übernehmen.
      }
      // Mit Tinte: Anmerkungen nicht ins Bild backen (sonst doppelt); andere Anmerkungen gehen dann verloren.
      if (hasInk) skipped.annotations += otherAnnotations;
      const k = renderScale(base.width, base.height, opts.longSide);
      const vp = page.getViewport({ scale: k });
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      await page.render({ canvas, viewport: vp, annotationMode: hasInk ? pdfjs.AnnotationMode.DISABLE : pdfjs.AnnotationMode.ENABLE }).promise;
      const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Seite konnte nicht gerendert werden.'))), 'image/jpeg', 0.85));
      const id = await storage.putFile(blob, { name: `${title} – Seite ${n}.jpg`, mimeType: 'image/jpeg' });
      pages.push({ id: newId(), ...pdfPageAttrs(base.width, base.height, `file:${id}`), strokes });
      page.cleanup();
    }
    opts.onProgress?.(pdf.numPages, pdf.numPages);
  } finally {
    canvas.width = canvas.height = 0;
    void task.destroy();
  }
  if (!pages.length) throw new Error('Das PDF enthält keine Seiten.');
  return { doc: { pages }, title, skipped };
}
