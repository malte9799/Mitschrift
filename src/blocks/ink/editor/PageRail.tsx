/** Seitenleiste der Handschrift (gemeinsame `Rail` mit Seiten-Vorschauen). */
import { useIsShort } from '@/hooks/useMedia';
import { memo, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '@/ui/Dialog';
import { Rail } from '@/blocks/workspace/Rail';
import { pageDims, type InkDoc, type InkPage } from '../model';
import { pageToSvg, svgDataUri } from '../render';
import { pageSrc } from './previewSrc';
import { deletePages, duplicatePages, movePages, readInk, type InkRef } from '../ops';
import { useInView } from './useInView';

const thumbCache = new WeakMap<InkPage, string>();
function thumbOf(p: InkPage): string {
  let u = thumbCache.get(p);
  if (!u) thumbCache.set(p, (u = svgDataUri(pageToSvg(p))));
  return u;
}

const noRoot = { current: null };

/** Vorschau in der Breite der Leiste, hoch wie quer; `maxHeight` begrenzt nur sehr hohe Seiten (und am Handy den Streifen). */
const Thumb = memo(function Thumb({ page, index, width, maxHeight }: { page: InkPage; index: number; width: number; maxHeight: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const visible = useInView(ref, noRoot, '200px 0px', index < 6);
  // Vorschau erst kurz nach der letzten Änderung neu rechnen (beim Schreiben ändert sich die Seite oft).
  const [src, setSrc] = useState<string | null>(() => (thumbCache.has(page) ? thumbOf(page) : null));
  useEffect(() => {
    if (!visible) return;
    if (thumbCache.has(page)) return setSrc(thumbOf(page));
    let alive = true;
    const t = window.setTimeout(() => {
      if (!page.bg) return setSrc(thumbOf(page));
      // Mit Hintergrundbild: erst ohne Bild zeigen, dann mit.
      setSrc((cur) => cur ?? svgDataUri(pageToSvg(page)));
      void pageSrc(page, 400).then((s) => {
        if (!alive) return;
        thumbCache.set(page, s);
        setSrc(s);
      });
    }, src ? 500 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `src` nur für die Verzögerung
  }, [visible, page]);

  const { w, h } = pageDims(page);
  const k = Math.min(width / w, maxHeight / h);
  return (
    <span ref={ref} className="ik-thumb" style={{ width: Math.round(w * k), height: Math.round(h * k), background: page.color }}>
      {src && <img src={src} alt="" draggable={false} />}
    </span>
  );
});

export function PageRail({ doc, ink, index, editable, mobile, onGoto, onJump, onAdd }: { doc: InkDoc; ink: InkRef; index: number; editable: boolean; mobile: boolean; onGoto: (i: number) => void; onJump: (pageId: string) => void; onAdd: (after: number) => void }) {
  const short = useIsShort();
  // Streifen unten nur hochkant; quer fehlt dafür die Höhe, dann steht die Leiste links.
  const strip = mobile && !short;
  return (
    <Rail
      items={doc.pages}
      index={index}
      editable={editable}
      mobile={strip}
      noun={['Seite', 'Seiten']}
      canDeleteAll
      thumb={(i) => <Thumb page={doc.pages[i]} index={i} width={strip ? 120 : short ? 96 : 152} maxHeight={strip ? 76 : short ? 190 : 300} />}
      onActive={onGoto}
      onAdd={onAdd}
      onDuplicate={(idx) => {
        const ids = duplicatePages(ink, idx);
        if (ids[0]) onJump(ids[0]);
        return ids;
      }}
      onMove={(idx, to) => {
        if (movePages(ink, idx, to)) onJump(doc.pages[index].id);
      }}
      onDelete={(idx) => {
        // Leere Seiten ohne Rückfrage; IDs merken, weil sich die Reihenfolge bis zur Antwort ändern kann (Sync).
        const ids = new Set(idx.map((i) => doc.pages[i].id));
        const strokes = idx.reduce((n, i) => n + doc.pages[i].strokes.length + (doc.pages[i].bg ? 1 : 0), 0);
        const text = idx.length === 1 ? `Seite ${idx[0] + 1} löschen?` : `${idx.length} Seiten löschen?`;
        void (async () => {
          if (strokes && !(await confirmDialog(`${text} Mit „Rückgängig“ lässt sich das zurückholen.`, { confirmLabel: 'Löschen', danger: true, preselect: true }))) return;
          deletePages(ink, (readInk(ink)?.pages ?? []).flatMap((p, i) => (ids.has(p.id) ? [i] : [])));
        })();
      }}
    />
  );
}

