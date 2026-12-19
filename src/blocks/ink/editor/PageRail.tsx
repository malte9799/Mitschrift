/** Seitenübersicht: Vorschaubilder, Springen, Duplizieren, Löschen, Verschieben, neue Seite. */
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/Icon';
import { confirmDialog } from '@/ui/Dialog';
import type { InkDoc, InkPage } from '../model';
import { pageToSvg, svgDataUri } from '../render';
import { pageSrc } from './previewSrc';
import { addPageAfter, deletePages, duplicatePage, movePage, type InkRef } from '../ops';
import { useInView } from './useInView';

const thumbCache = new WeakMap<InkPage, string>();
function thumbOf(p: InkPage): string {
  let u = thumbCache.get(p);
  if (!u) thumbCache.set(p, (u = svgDataUri(pageToSvg(p))));
  return u;
}

const Thumb = memo(function Thumb({ page, index, total, active, editable, ink, onGoto, rootRef }: { page: InkPage; index: number; total: number; active: boolean; editable: boolean; ink: InkRef; onGoto: (i: number) => void; rootRef: React.RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLLIElement>(null);
  const visible = useInView(ref, rootRef, '200px 0px', index < 6);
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

  const del = async () => {
    const hasInk = page.strokes.length > 0;
    if (!hasInk || (await confirmDialog(`Seite ${index + 1} löschen? Sie lässt sich mit „Rückgängig“ zurückholen.`, { confirmLabel: 'Löschen', danger: true }))) deletePages(ink, [index]);
  };
  return (
    <li ref={ref} className={`ik-thumb${active ? ' is-active' : ''}`}>
      <button type="button" className="ik-thumb-img" onClick={() => onGoto(index)} aria-label={`Zu Seite ${index + 1} springen`} aria-current={active ? 'true' : undefined} style={{ aspectRatio: pageAspect(page) }}>
        {src && <img src={src} alt="" draggable={false} />}
      </button>
      <span className="ik-thumb-no">{index + 1}</span>
      {editable && (
        <span className="ik-thumb-actions">
          <button type="button" className="ik-btn" aria-label="Seite nach oben" title="Nach oben" disabled={index === 0} onClick={() => movePage(ink, index, index - 1)}>
            <Icon name="arrowUp" />
          </button>
          <button type="button" className="ik-btn" aria-label="Seite nach unten" title="Nach unten" disabled={index === total - 1} onClick={() => movePage(ink, index, index + 1)}>
            <Icon name="arrowDown" />
          </button>
          <button type="button" className="ik-btn" aria-label="Seite duplizieren" title="Duplizieren" onClick={() => duplicatePage(ink, index)}>
            <Icon name="copy" />
          </button>
          <button type="button" className="ik-btn ik-danger" aria-label="Seite löschen" title="Löschen" onClick={del}>
            <Icon name="trash" />
          </button>
        </span>
      )}
    </li>
  );
});

const pageAspect = (p: InkPage) => {
  const land = p.orientation === 'landscape';
  const sq = p.size === 'square';
  return sq ? '1 / 1' : land ? '1.414 / 1' : '1 / 1.414';
};

export function PageRail({ doc, ink, activeIndex, editable, onGoto, onClose }: { doc: InkDoc; ink: InkRef; activeIndex: number; editable: boolean; onGoto: (i: number) => void; onClose: () => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  return (
    <aside className="ik-rail" aria-label="Seitenübersicht">
      <div className="ik-rail-head">
        <strong>Seiten</strong>
        <button type="button" className="ik-btn ik-rail-close" aria-label="Seitenübersicht schließen" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      <div className="ik-rail-list" ref={listRef}>
        <ol>
          {doc.pages.map((p, i) => (
            <Thumb key={p.id} page={p} index={i} total={doc.pages.length} active={i === activeIndex} editable={editable} ink={ink} onGoto={onGoto} rootRef={listRef} />
          ))}
        </ol>
      </div>
      {editable && (
        <button type="button" className="ik-rail-add" onClick={() => addPageAfter(ink, doc.pages.length - 1)}>
          <Icon name="plus" />
          <span>Neue Seite</span>
        </button>
      )}
    </aside>
  );
}
