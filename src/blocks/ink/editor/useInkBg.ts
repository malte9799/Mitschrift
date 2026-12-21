import { useEffect, useState } from 'react';
import { resolveSrc } from '@/editor/image/files';

const cache = new Map<string, Promise<HTMLImageElement | null>>();

/** Lädt und dekodiert ein Seiten-Hintergrundbild (`file:<id>`), je Quelle nur einmal. */
export function loadInkBg(bg: string): Promise<HTMLImageElement | null> {
  let p = cache.get(bg);
  if (!p) {
    p = resolveSrc(bg).then(
      (url) =>
        new Promise<HTMLImageElement | null>((res) => {
          if (!url) return res(null);
          const img = new Image();
          img.onload = () => res(img);
          img.onerror = () => res(null);
          img.src = url;
        }),
      () => null,
    );
    cache.set(bg, p);
    // Fehlt die Datei (noch), beim nächsten Mal neu versuchen; alte Bilder freigeben, sonst füllt ein langes PDF den Speicher.
    void p.then((img) => void (img || cache.delete(bg)));
    if (cache.size > 24) cache.delete(cache.keys().next().value!);
  }
  return p;
}

/** Hintergrundbild einer Seite; `null`, solange es lädt oder fehlt (Datei nur auf anderem Gerät). */
export function useInkBg(bg: string): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    let alive = true;
    setImg(null);
    if (bg) void loadInkBg(bg).then((i) => alive && setImg(i));
    return () => {
      alive = false;
    };
  }, [bg]);
  return img;
}

/** Blob-URL des Hintergrunds für <img> in Vorschauen (`''`, solange sie lädt). */
export function useInkBgUrl(bg: string): string {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let alive = true;
    setUrl('');
    if (bg) void resolveSrc(bg).then((u) => alive && setUrl(u), () => {});
    return () => {
      alive = false;
    };
  }, [bg]);
  return url;
}
