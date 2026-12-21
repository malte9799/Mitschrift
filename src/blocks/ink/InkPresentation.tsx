/** Vorführen einer Handschrift im Vollbild: Seite für Seite, mit Laserpointer – bedient wie die Präsentationen. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '@/ui/Icon';
import { pageDims, type InkDoc, type InkPage } from './model';
import { usePageSrc } from './editor/previewSrc';

function PageImage({ page, box }: { page: InkPage; box: { w: number; h: number } }) {
  const src = usePageSrc(page, 2400);
  const { w, h } = pageDims(page);
  const k = Math.min(box.w / w, box.h / h);
  return <img src={src} alt="" draggable={false} style={{ display: 'block', width: w * k, height: h * k }} />;
}

export function InkPresentation({ ink: live, startAt, onClose, onPageChange }: { ink: InkDoc; startAt: number; onClose: () => void; onPageChange?: (index: number) => void }) {
  // Stand beim Start, damit gelöschte Seiten (Sync) die Vorführung nicht stören.
  const [ink] = useState(live);
  const total = ink.pages.length;
  const last = total - 1;
  const [index, setIndex] = useState(() => Math.max(0, Math.min(last, startAt)));
  const [laser, setLaser] = useState(false);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef(0);
  const viewRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const m = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
    // Wie bei Präsentationen: Vollbild an, Seite dahinter scrollt nicht.
    if (document.fullscreenEnabled && !document.fullscreenElement) void document.documentElement.requestFullscreen().catch(() => undefined);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(idleTimer.current);
      document.body.style.overflow = overflow;
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);
  useEffect(() => {
    onPageChange?.(index);
  }, [index]); // eslint-disable-line react-hooks/exhaustive-deps -- nur bei Seitenwechsel melden

  const go = useCallback((d: number) => setIndex((i) => Math.max(0, Math.min(last, i + d))), [last]);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const onButton = !!(e.target as HTMLElement | null)?.closest?.('.pp-bar button');
      const k = e.key;
      if (onButton && (k === 'Enter' || k === ' ')) return;
      if (k === 'Escape') onClose();
      else if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) go(1);
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) go(-1);
      else if (k === 'Home') setIndex(0);
      else if (k === 'End') setIndex(last);
      else if (k.toLowerCase() === 'l') setLaser((v) => !v);
      else if (k.toLowerCase() === 'f') toggleFullscreen();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, last, onClose]);

  const touch = useRef<{ x: number; y: number; type: string } | null>(null);
  const swiped = useRef(false);
  const page = ink.pages[index];
  if (!page) return null;
  return createPortal(
    <div
      ref={rootRef}
      tabIndex={-1}
      className={`pp-root${idle ? ' is-idle' : ''}${laser ? ' has-laser' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Handschrift präsentieren"
      onMouseMove={(e) => {
        if (laser) setPointer({ x: e.clientX, y: e.clientY });
        setIdle(false);
        window.clearTimeout(idleTimer.current);
        idleTimer.current = window.setTimeout(() => setIdle(true), 2500);
      }}
    >
      <div className="pp-sr" aria-live="polite" role="status">
        Seite {index + 1} von {total}
      </div>
      <div
        ref={viewRef}
        className="pp-view"
        onPointerDown={(e) => {
          touch.current = { x: e.clientX, y: e.clientY, type: e.pointerType };
          swiped.current = false;
        }}
        onPointerUp={(e) => {
          const s = touch.current;
          if (!s || s.type === 'mouse') return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 50 && Math.abs(e.clientY - s.y) < 90) {
            swiped.current = true;
            go(dx < 0 ? 1 : -1);
          }
        }}
        onClick={(e) => {
          if (swiped.current) return void (swiped.current = false);
          go(touch.current && touch.current.type !== 'mouse' && e.clientX < window.innerWidth / 2 ? -1 : 1);
        }}
      >
        {box.w > 0 && <PageImage key={page.id} page={page} box={box} />}
      </div>
      {laser && pointer && <div className="pp-laser" style={{ left: pointer.x, top: pointer.y }} />}
      <div className="pp-bar" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Vorherige Seite" title="Zurück (←)">
          <Icon name="arrowLeft" />
        </button>
        <span className="pp-count">
          {index + 1} <em>/ {total}</em>
        </span>
        <button type="button" onClick={() => go(1)} disabled={index === last} aria-label="Nächste Seite" title="Weiter (→)">
          <Icon name="arrowRight" />
        </button>
        <span className="pp-sep" />
        <button type="button" className={laser ? 'is-on' : ''} aria-pressed={laser} onClick={() => setLaser((v) => !v)} aria-label="Laserpointer" title="Laserpointer (L)">
          <Icon name="laser" />
        </button>
        <button type="button" onClick={toggleFullscreen} aria-label="Vollbild" title="Vollbild (F)">
          <Icon name="expand" />
        </button>
        <span className="pp-sep" />
        <button type="button" onClick={onClose} aria-label="Beenden" title="Beenden (Esc)">
          <Icon name="x" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
