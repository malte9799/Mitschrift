/** Eine Seite: Papier-, Tinten- und Overlay-Canvas. Nur sichtbare Seiten haben Canvases. */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/ui/Icon';
import { pageDims, PEN_COLORS, type InkPage } from '../model';
import { drawPaper, drawStroke, paintOrder } from '../render';
import { emptyScene, LASER_MS, paintOverlay, unionBounds, type PageCtl, type Registry } from './pageCtl';
import { useInView } from './useInView';
import { useInkBg } from './useInkBg';

const MAX_SIDE = 4096;

export interface SelectionActions {
  recolor(color: string): void;
  duplicate(): void;
  copy(): void;
  remove(): void;
}

interface Props {
  page: InkPage;
  index: number;
  total: number;
  /** Pixel je pt, auf den die Canvases scharf gerechnet werden (folgt dem Zoom mit Verzögerung). */
  rasterScale: number;
  registry: Registry;
  scrollRoot: React.RefObject<HTMLElement | null>;
  /** IDs der Lasso-Auswahl auf dieser Seite. */
  selected: string[] | null;
  actions: SelectionActions | null;
  onPageRef: (id: string, el: HTMLElement | null) => void;
}

export const PageView = memo(function PageView({ page, index, total, rasterScale, registry, scrollRoot, selected, actions, onPageRef }: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const overRef = useRef<HTMLCanvasElement>(null);
  const visible = useInView(elRef, scrollRoot, '120% 0px', index < 2);
  const { w, h } = pageDims(page);
  const [colorOpen, setColorOpen] = useState(false);
  const bgImg = useInkBg(visible ? page.bg : '');

  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const k = Math.max(0.2, Math.min(rasterScale * dpr, MAX_SIDE / Math.max(w, h)));
  const px = { w: Math.round(w * k), h: Math.round(h * k) };

  // Der Zustand-Block lebt außerhalb von React; jede Seite hat genau einen.
  const ctlRef = useRef<PageCtl | null>(null);
  const kRef = useRef(k);
  kRef.current = k;
  if (!ctlRef.current) {
    let raf = 0;
    let rafInk = 0;
    const ctl: PageCtl = {
      id: page.id,
      el: null as unknown as HTMLElement,
      page,
      scene: emptyScene(),
      view: null,
      cssScale: () => (overRef.current?.clientWidth || ctl.el.clientWidth || 1) / pageDims(ctl.page).w,
      invalidate() {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const c = overRef.current;
          const ctx = c?.getContext('2d');
          if (!c || !ctx) return;
          const alive = paintOverlay(ctx, ctl, kRef.current, performance.now());
          if (alive) ctl.invalidate();
        });
      },
      invalidateInk() {
        if (rafInk) return;
        rafInk = requestAnimationFrame(() => {
          rafInk = 0;
          drawInk(ctl);
        });
      },
    };
    ctlRef.current = ctl;
  }
  const ctl = ctlRef.current;
  ctl.page = page;
  ctl.id = page.id;

  function drawInk(c: PageCtl) {
    const cv = inkRef.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(kRef.current, 0, 0, kRef.current, 0, 0);
    const v = c.view;
    const strokes = v ? [...c.page.strokes.filter((s) => !v.hidden.has(s.id)), ...v.extra] : c.page.strokes;
    for (const s of paintOrder(strokes)) drawStroke(ctx, s);
  }

  useLayoutEffect(() => {
    ctl.el = elRef.current!;
    registry.set(page.id, ctl);
    onPageRef(page.id, elRef.current);
    return () => {
      if (registry.get(page.id) === ctl) registry.delete(page.id);
      onPageRef(page.id, null);
    };
  }, [ctl, registry, page.id, onPageRef]);

  // Papier: nur bei geänderten Eigenschaften oder Größe.
  const { template, size, orientation, color, w: pw, h: ph, bg } = page;
  useLayoutEffect(() => {
    const cv = paperRef.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPaper(ctx, { template, size, orientation, color, w: pw, h: ph, bg }, bgImg);
  }, [visible, template, size, orientation, color, pw, ph, bg, bgImg, px.w, px.h, k]);

  // Tinte: nur wenn sich die Strichliste dieser Seite geändert hat (oder die Größe).
  useLayoutEffect(() => {
    ctl.view = null;
    ctl.scene.pending = null;
    if (ctl.scene.selection) ctl.scene.selection.drag = null;
    ctl.el?.classList.remove('is-dragging');
    drawInk(ctl);
    ctl.invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- drawInk liest nur Refs
  }, [visible, page.strokes, px.w, px.h, k]);

  // Auswahl-Rahmen.
  const box = useMemo(() => {
    if (!selected?.length) return null;
    const ids = new Set(selected);
    return unionBounds(page.strokes.filter((s) => ids.has(s.id)));
  }, [selected, page.strokes]);
  useLayoutEffect(() => {
    ctl.scene.selection = selected?.length && box ? { ids: selected, box, drag: null } : null;
    ctl.invalidate();
  }, [ctl, selected, box, px.w]);
  useEffect(() => {
    if (!selected) setColorOpen(false);
  }, [selected]);

  // Laser-Spur läuft nach dem Loslassen weiter aus; Zustand beim Verlassen der Seite aufräumen.
  useEffect(() => () => void (ctl.scene.laser = []), [ctl]);
  void LASER_MS;

  const below = box ? box.y < 64 : false;
  return (
    <div className="ik-page-wrap" data-pid={page.id}>
      <div
        ref={elRef}
        className="ik-page"
        data-pid={page.id}
        data-index={index}
        style={{ ['--pw' as string]: w, aspectRatio: `${w} / ${h}`, background: color }}
      >
        {visible && (
          <>
            <canvas ref={paperRef} className="ik-canvas" width={px.w} height={px.h} aria-hidden="true" />
            <canvas ref={inkRef} className="ik-canvas" width={px.w} height={px.h} aria-hidden="true" />
            <canvas ref={overRef} className="ik-canvas ik-over" width={px.w} height={px.h} role="img" aria-label={`Seite ${index + 1} von ${total}`} />
          </>
        )}
        {actions && box && (
          <div
            className={`ik-selbar${below ? ' is-below' : ''}`}
            style={{ left: `${((box.x + box.w / 2) / w) * 100}%`, top: `${((below ? box.y + box.h : box.y) / h) * 100}%` }}
            role="toolbar"
            aria-label="Auswahl"
          >
            {colorOpen ? (
              <div className="ik-selbar-colors">
                {PEN_COLORS.map((c) => (
                  <button key={c} type="button" className="ik-swatch" style={{ background: c }} aria-label={`Farbe ${c}`} onClick={() => { actions.recolor(c); setColorOpen(false); }} />
                ))}
                <label className="ik-swatch ik-swatch-custom" title="Eigene Farbe">
                  <input type="color" aria-label="Eigene Farbe" onChange={(e) => actions.recolor(e.target.value)} />
                </label>
              </div>
            ) : (
              <>
                <button type="button" className="ws-btn" onClick={() => setColorOpen(true)} aria-label="Farbe ändern" title="Farbe ändern">
                  <Icon name="palette" />
                </button>
                <button type="button" className="ws-btn" onClick={actions.duplicate} aria-label="Duplizieren" title="Duplizieren">
                  <Icon name="copy" />
                </button>
                <button type="button" className="ws-btn has-text" onClick={actions.copy} aria-label="Kopieren" title="Kopieren (zum Einfügen auf einer anderen Seite)">
                  Kopieren
                </button>
                <button type="button" className="ws-btn ik-danger" onClick={actions.remove} aria-label="Löschen" title="Löschen">
                  <Icon name="trash" />
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="ik-page-no">
        {index + 1} / {total}
      </div>
    </div>
  );
});
