/**
 * Vorschaubilder von Seiten (SVG als <img>). Ein SVG im <img> lädt keine Blob-URLs; deshalb wird das
 * Hintergrundbild einmal verkleinert zur Data-URI gerechnet (je Quelle und Größe zwischengespeichert).
 */
import { useEffect, useState } from 'react';
import type { InkPage } from '../model';
import { pageToSvg, svgDataUri } from '../render';
import { loadInkBg } from './useInkBg';

const cache = new Map<string, Promise<string>>();

/** Hintergrundbild als JPEG-Data-URI mit höchstens `maxSide` Pixeln an der langen Seite; `''` wenn nicht lesbar. */
export function inkBgDataUri(bg: string, maxSide: number): Promise<string> {
  const key = `${maxSide}|${bg}`;
  let p = cache.get(key);
  if (!p) {
    p = loadInkBg(bg).then((img) => {
      if (!img) return '';
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
      try {
        return c.toDataURL('image/jpeg', 0.75);
      } catch {
        return '';
      }
    });
    cache.set(key, p);
    void p.then((uri) => void (uri || cache.delete(key)));
  }
  return p;
}

/** SVG-Data-URI einer Seite inklusive Hintergrundbild. */
export async function pageSrc(page: InkPage, maxSide = 700): Promise<string> {
  const bgHref = page.bg ? await inkBgDataUri(page.bg, maxSide) : '';
  return svgDataUri(pageToSvg(page, { bgHref: bgHref || undefined }));
}

/** Wie `pageSrc`, als Hook: zeigt zuerst die Seite ohne Hintergrund, sobald das Bild da ist mit. */
export function usePageSrc(page: InkPage, maxSide = 700): string {
  const [src, setSrc] = useState(() => svgDataUri(pageToSvg(page)));
  useEffect(() => {
    let alive = true;
    setSrc(svgDataUri(pageToSvg(page)));
    if (page.bg) void pageSrc(page, maxSide).then((s) => alive && setSrc(s));
    return () => {
      alive = false;
    };
  }, [page, maxSide]);
  return src;
}
