/**
 * Apple Keynote (.key): proprietäres Format (Protobuf-Streams, Snappy). Wir lesen nichts davon,
 * sondern nehmen höchstens das Vorschaubild der ersten Folie aus dem Archiv mit.
 */
import { unzipSync } from 'fflate';
import { type Slide, SLIDE_H, newId, slideWidth } from '@/blocks/presentation/model';
import { type ImportContext, type ImportResult, PresentationImportError, aspectFor, mimeOf } from './units';

export const KEYNOTE_HINT = 'Keynote-Dateien lassen sich nur eingeschränkt übernehmen. Besser: In Keynote „Ablage › Exportieren › PowerPoint“ wählen und die .pptx-Datei importieren.';

const CANDIDATES = ['preview.jpg', 'QuickLook/Preview.jpg', 'QuickLook/Thumbnail.jpg', 'preview.png', 'QuickLook/Preview.png', 'preview-web.jpg'];

/** Breite und Höhe aus dem JPEG- bzw. PNG-Kopf. */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], h: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23] };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + len;
    }
  }
  return null;
}

/** Liefert eine Ein-Folien-Präsentation mit dem Vorschaubild, oder `deck.slides` leer, wenn nichts Brauchbares im Archiv liegt. */
export async function importKeynote(bytes: Uint8Array, ctx: ImportContext): Promise<ImportResult> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new PresentationImportError('Diese Keynote-Datei lässt sich nicht als Archiv öffnen. ' + KEYNOTE_HINT);
  }
  const key = CANDIDATES.find((c) => files[c]);
  const slides: Slide[] = [];
  let aspect: '16:9' | '4:3' = '16:9';
  if (key) {
    const size = imageSize(files[key]);
    if (size) aspect = aspectFor(size.w, size.h);
    const src = await ctx.storeImage(new Blob([files[key] as BlobPart], { type: mimeOf(key) ?? 'image/jpeg' })).catch(() => null);
    if (src) {
      slides.push({
        id: newId('s'),
        data: {
          layout: 'blank',
          background: { kind: 'theme' },
          transition: { type: 'none', duration: 400, direction: 'left' },
          notes: '',
          skip: false,
          elements: [{ id: newId(), type: 'image', src, alt: 'Vorschau der ersten Folie', fit: 'contain', radius: 0, x: 0, y: 0, w: slideWidth(aspect), h: SLIDE_H, rotation: 0, opacity: 1 }],
        },
      });
    }
  }
  return { title: '', deck: { theme: 'dunkel', aspect, slides }, warnings: [KEYNOTE_HINT] };
}
