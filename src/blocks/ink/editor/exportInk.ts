/** Export einer Handschrift: PNG je Seite, SVG je Seite, PDF mit allen Seiten. */
import { pageDims, type InkDoc, type InkPage } from '../model';
import { drawPaper, isDark, drawStroke, paintOrder, pageToSvg } from '../render';
import { inkBgDataUri } from './previewSrc';
import { loadInkBg } from './useInkBg';
import { buildPdf, type PdfPage } from './pdf';

async function renderPage(page: InkPage, scale: number): Promise<HTMLCanvasElement> {
  const bg = page.bg ? await loadInkBg(page.bg) : null;
  const { w, h } = pageDims(page);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext('2d')!;
  ctx.setTransform(c.width / w, 0, 0, c.height / h, 0, 0);
  drawPaper(ctx, page, bg);
  for (const s of paintOrder(page.strokes)) drawStroke(ctx, s, false, isDark(page.color) && !page.bg);
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Bild konnte nicht erzeugt werden'))), type, q));

/** Eine Seite als PNG. `scale` = Pixel je pt (2 ≈ 144 dpi). */
export async function exportPagePng(page: InkPage, scale: number): Promise<Blob> {
  return toBlob(await renderPage(page, scale), 'image/png');
}

/** Eine Seite als SVG (Vektor); ein Hintergrundbild (PDF-Seite) wird eingebettet. */
export async function exportPageSvg(page: InkPage): Promise<Blob> {
  const bgHref = page.bg ? await inkBgDataUri(page.bg, 2400) : '';
  return new Blob([pageToSvg(page, { bgHref: bgHref || undefined })], { type: 'image/svg+xml;charset=utf-8' });
}

/** Alle Seiten als PDF (je Seite ein JPEG in doppelter Auflösung, in Seitengröße eingebettet). */
export async function exportInkPdf(doc: InkDoc, title: string): Promise<Blob> {
  const pages: PdfPage[] = [];
  for (const p of doc.pages) {
    const c = await renderPage(p, 2);
    const jpeg = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer());
    const { w, h } = pageDims(p);
    pages.push({ w, h, jpeg, iw: c.width, ih: c.height });
    c.width = c.height = 0; // Speicher freigeben
  }
  return new Blob([buildPdf(pages, title) as BlobPart], { type: 'application/pdf' });
}
