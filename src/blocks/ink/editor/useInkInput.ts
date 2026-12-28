/**
 * Zeigereingabe der Handschrift (Pointer Events, ein Satz Listener am Scroll-Container).
 *
 * Eingabe-Regeln (wie „Nur Stift“ in GoodNotes):
 *  - Stift und Maus bedienen das gewählte Werkzeug.
 *  - Ein Finger zeichnet nur, wenn „Mit Finger zeichnen“ an ist UND in dieser Sitzung noch nie ein Stift erkannt wurde.
 *    Sobald ein Stift gesehen wurde, ist der Finger immer Navigation: ein Finger schiebt, zwei Finger zoomen und schieben.
 *  - Solange ein Stift aufliegt, werden Finger ignoriert (Handballen-Ablehnung).
 *  - Nur lesen: Finger und Stift navigieren, nichts wird gezeichnet.
 * Während der Geste wird nur in Refs/Canvas geschrieben (kein React-Render); geschrieben wird einmal beim Loslassen.
 */
import { useEffect, useRef, type RefObject } from 'react';

type Ref<T> = { current: T };
import { newId, pageDims, strokeInLasso, transformStroke, type InkDoc, type InkStroke } from '../model';
import { addStrokes, replaceStrokes, type InkRef } from '../ops';
import { EraseSession } from './eraser';
import { hitHandle, inBox } from './lasso';
import type { PageCtl, Registry } from './pageCtl';
import { recognizeShape, straightLine } from './shapes';
import { drawIdOf, ERASER_SIZES, strokeToolOf, type ToolPrefs } from './toolState';
import { haptic } from '@/platform/haptic';

export interface Sel {
  pageId: string;
  ids: string[];
}

export interface InkInputOptions {
  ink: InkRef;
  editable: boolean;
  scroll: RefObject<HTMLElement | null>;
  registry: Registry;
  prefs: Ref<ToolPrefs>;
  fingerDraws: Ref<boolean>;
  doc: Ref<InkDoc | null>;
  sel: Ref<Sel | null>;
  setSel(s: Sel | null): void;
  /** Zoom um einen Fixpunkt: Faktor, Punkt vorher (a), Punkt nachher (b), Client-Koordinaten. */
  zoomBy(factor: number, ax: number, ay: number, bx?: number, by?: number): void;
  onActivePage(id: string): void;
}

/** Sobald in dieser Sitzung ein Stift gesehen wurde, ist der Finger nur noch Navigation. */
let penSeen = false;

const HOLD_PEN_MS = 600;
const HOLD_HIGHLIGHTER_MS = 500;

type Gesture =
  | { kind: 'draw'; id: number; ctl: PageCtl; touch: boolean; pts: number[]; stroke: InkStroke; formTool: boolean; timer: number; hx: number; hy: number; snapped: boolean; cx: number; cy: number }
  | { kind: 'erase'; id: number; ctl: PageCtl; session: EraseSession; last: [number, number]; r: number }
  | { kind: 'lasso'; id: number; ctl: PageCtl; poly: number[] }
  | { kind: 'move'; id: number; ctl: PageCtl; sx: number; sy: number }
  | { kind: 'scale'; id: number; ctl: PageCtl; anchor: [number, number]; d0: number }
  | { kind: 'laser'; id: number; ctl: PageCtl };

export function useInkInput(opts: InkInputOptions) {
  const o = useRef(opts);
  o.current = opts;

  useEffect(() => {
    const root = opts.scroll.current;
    if (!root) return;
    const el: HTMLElement = root;
    let g: Gesture | null = null;
    /** Geste `g` läuft mit dem Finger; letzte Stelle davon. */
    let byTouch = false;
    let at = { x: 0, y: 0 };
    const penIds = new Set<number>();
    const touches = new Map<number, { x: number; y: number }>();
    let velocity = { x: 0, y: 0, t: 0 };
    let inertia = 0;
    let hover: PageCtl | null = null;

    const toPage = (ctl: PageCtl, cx: number, cy: number): [number, number] => {
      const r = ctl.el.getBoundingClientRect();
      const d = pageDims(ctl.page);
      return [((cx - r.left) / r.width) * d.w, ((cy - r.top) / r.height) * d.h];
    };
    const pressureOf = (e: PointerEvent) => (e.pointerType === 'pen' && e.pressure > 0 ? Math.max(0.05, Math.min(1, e.pressure)) : 0.5);
    const ctlOf = (t: EventTarget | null): PageCtl | null => {
      const page = (t as Element | null)?.closest?.('.ik-page') as HTMLElement | null;
      return page?.dataset.pid ? (o.current.registry.get(page.dataset.pid) ?? null) : null;
    };
    const pageIndex = (ctl: PageCtl) => o.current.doc.current?.pages.findIndex((p) => p.id === ctl.id) ?? -1;
    const mk = (tool: InkStroke['tool'], color: string, width: number, pts: number[], shape = false): InkStroke => ({ id: newId(), tool, color, width, pts, ...(shape ? { shape: true } : {}) });

    /* ------------------------------------------------------------ Navigation (Finger) */

    const stopInertia = () => {
      if (inertia) cancelAnimationFrame(inertia);
      inertia = 0;
    };
    const startInertia = () => {
      let vx = velocity.x;
      let vy = velocity.y;
      if (performance.now() - velocity.t > 80 || Math.hypot(vx, vy) < 0.3) return;
      let last = performance.now();
      const step = (now: number) => {
        const dt = now - last;
        last = now;
        el.scrollLeft -= vx * dt;
        el.scrollTop -= vy * dt;
        const f = Math.pow(0.94, dt / 16);
        vx *= f;
        vy *= f;
        inertia = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
      };
      inertia = requestAnimationFrame(step);
    };
    const center = () => {
      const p = [...touches.values()];
      return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 };
    };

    function navDown(e: PointerEvent) {
      stopInertia();
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* Zeiger schon weg */
      }
      velocity = { x: 0, y: 0, t: 0 };
    }
    function navMove(e: PointerEvent) {
      const prev = touches.get(e.pointerId);
      if (!prev) return;
      const before = center();
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = center();
      if (touches.size >= 2 && before.d > 0 && now.d > 0) {
        o.current.zoomBy(now.d / before.d, before.x, before.y, now.x, now.y);
      } else {
        const dx = now.x - before.x;
        const dy = now.y - before.y;
        el.scrollLeft -= dx;
        el.scrollTop -= dy;
        const t = performance.now();
        const dt = Math.max(1, t - velocity.t || 16);
        velocity = { x: dx / dt, y: dy / dt, t };
      }
    }
    function navUp(e: PointerEvent) {
      if (!touches.delete(e.pointerId)) return;
      if (touches.size === 0) startInertia();
    }

    /* ------------------------------------------------------------ Zeichnen */

    function commitStroke(gs: Extract<Gesture, { kind: 'draw' }>, finish: boolean) {
      window.clearTimeout(gs.timer);
      const ctl = gs.ctl;
      let stroke = gs.stroke;
      if (finish && gs.formTool && !gs.snapped) {
        const r = recognizeShape(stroke.pts);
        if (r) stroke = { ...stroke, pts: r.pts, shape: true };
      }
      ctl.scene.live = null;
      if (finish && stroke.pts.length >= 3) {
        ctl.scene.pending = stroke;
        if (!addStrokes(o.current.ink, pageIndex(ctl), [stroke])) ctl.scene.pending = null;
      }
      ctl.invalidate();
    }

    function armHold(gs: Extract<Gesture, { kind: 'draw' }>) {
      window.clearTimeout(gs.timer);
      if (gs.formTool) return;
      const hi = gs.stroke.tool === 'highlighter';
      gs.timer = window.setTimeout(() => {
        if (g !== gs || gs.snapped || gs.pts.length < 6) return;
        const r = hi ? straightLine(gs.pts) : recognizeShape(gs.pts);
        if (!r) return;
        gs.snapped = true;
        gs.stroke = { ...gs.stroke, pts: r.pts, shape: true };
        gs.ctl.scene.live = gs.stroke;
        gs.ctl.invalidate();
        haptic();
      }, hi ? HOLD_HIGHLIGHTER_MS : HOLD_PEN_MS);
    }

    function startDraw(e: PointerEvent, ctl: PageCtl, touch: boolean, formTool: boolean) {
      const p = o.current.prefs.current;
      const id = formTool ? 'shape' : (drawIdOf(p.tool) ?? 'pen');
      const tool = formTool ? p.penType : strokeToolOf(p);
      const [x, y] = toPage(ctl, e.clientX, e.clientY);
      const pts = [x, y, pressureOf(e)];
      const stroke = mk(tool, p.color[id], p.width[id], pts);
      const gs: Gesture = { kind: 'draw', id: e.pointerId, ctl, touch, pts, stroke, formTool, timer: 0, hx: e.clientX, hy: e.clientY, snapped: false, cx: e.clientX, cy: e.clientY };
      g = gs;
      ctl.scene.live = stroke;
      armHold(gs);
      ctl.invalidate();
    }

    function moveDraw(gs: Extract<Gesture, { kind: 'draw' }>, e: PointerEvent) {
      gs.cx = e.clientX;
      gs.cy = e.clientY;
      if (gs.snapped) return;
      const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
      const evs = list.length ? list : [e];
      let added = false;
      for (const ev of evs) {
        const [x, y] = toPage(gs.ctl, ev.clientX, ev.clientY);
        const n = gs.pts.length;
        if (Math.hypot(x - gs.pts[n - 3], y - gs.pts[n - 2]) < 0.15) continue;
        gs.pts.push(x, y, pressureOf(ev));
        added = true;
      }
      if (!added) return;
      if (Math.hypot(e.clientX - gs.hx, e.clientY - gs.hy) > 3) {
        gs.hx = e.clientX;
        gs.hy = e.clientY;
        armHold(gs);
      }
      gs.stroke = { ...gs.stroke, pts: gs.pts.slice() };
      gs.ctl.scene.live = gs.stroke;
      gs.ctl.invalidate();
    }

    /* ------------------------------------------------------------ Radierer */

    function eraseTo(gs: Extract<Gesture, { kind: 'erase' }>, x: number, y: number) {
      const changed = gs.session.line(gs.last[0], gs.last[1], x, y, gs.r);
      gs.last = [x, y];
      gs.ctl.scene.cursor = { x, y, r: gs.r };
      if (changed) {
        gs.ctl.view = gs.session.view();
        gs.ctl.invalidateInk();
      }
      gs.ctl.invalidate();
    }

    /* ------------------------------------------------------------ Lasso */

    function selectionBox(ctl: PageCtl) {
      const sel = o.current.sel.current;
      return sel && sel.pageId === ctl.id ? ctl.scene.selection?.box ?? null : null;
    }

    function endLasso(gs: Extract<Gesture, { kind: 'lasso' }>) {
      const { ctl, poly } = gs;
      ctl.scene.lasso = null;
      ctl.invalidate();
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < poly.length; i += 2) {
        x0 = Math.min(x0, poly[i]);
        x1 = Math.max(x1, poly[i]);
        y0 = Math.min(y0, poly[i + 1]);
        y1 = Math.max(y1, poly[i + 1]);
      }
      if (poly.length < 8 || x1 - x0 < 6 || y1 - y0 < 6) {
        o.current.setSel(null);
        return;
      }
      const ids = ctl.page.strokes.filter((s) => strokeInLasso(s, poly)).map((s) => s.id);
      o.current.setSel(ids.length ? { pageId: ctl.id, ids } : null);
    }

    function dragSel(ctl: PageCtl, drag: { dx: number; dy: number; s: number; ox: number; oy: number }) {
      const sel = ctl.scene.selection;
      if (!sel) return;
      sel.drag = drag;
      ctl.view = { hidden: new Set(sel.ids), extra: [] };
      ctl.el.classList.add('is-dragging');
      ctl.invalidateInk();
      ctl.invalidate();
    }

    function endDrag(ctl: PageCtl) {
      const sel = ctl.scene.selection;
      const d = sel?.drag;
      ctl.el.classList.remove('is-dragging');
      if (!sel || !d) return;
      const moved = Math.hypot(d.dx, d.dy) > 0.5 || Math.abs(d.s - 1) > 0.005;
      if (!moved) {
        sel.drag = null;
        ctl.view = null;
        ctl.invalidateInk();
        ctl.invalidate();
        return;
      }
      const ids = new Set(sel.ids);
      const map = new Map<string, InkStroke[]>();
      for (const s of ctl.page.strokes) if (ids.has(s.id)) map.set(s.id, [transformStroke(s, { dx: d.dx, dy: d.dy, sx: d.s, sy: d.s, ox: d.ox, oy: d.oy })]);
      if (!replaceStrokes(o.current.ink, pageIndex(ctl), map)) {
        sel.drag = null;
        ctl.view = null;
        ctl.invalidateInk();
        ctl.invalidate();
      }
    }

    /** Geste verwerfen, ohne etwas zu schreiben. */
    function abort() {
      const gs = g;
      if (!gs) return;
      g = null;
      const { ctl } = gs;
      if (gs.kind === 'draw') {
        window.clearTimeout(gs.timer);
        ctl.scene.live = null;
      } else if (gs.kind === 'lasso') ctl.scene.lasso = null;
      else if (gs.kind === 'laser') ctl.scene.laser = [];
      else {
        if (gs.kind === 'erase') ctl.scene.cursor = null;
        else if (ctl.scene.selection) ctl.scene.selection.drag = null;
        ctl.view = null;
        ctl.el.classList.remove('is-dragging');
        ctl.invalidateInk();
      }
      ctl.invalidate();
    }

    /* ------------------------------------------------------------ Ereignisse */

    function onDown(e: PointerEvent) {
      const t = e.target as Element;
      if (t.closest?.('.ik-selbar')) return;
      if (e.pointerType === 'pen') {
        penSeen = true;
        penIds.add(e.pointerId);
        // Der Handballen lag schon auf: Er darf weder weiterzeichnen noch die Seite unter dem Stift wegschieben.
        if (g && byTouch) abort();
        touches.clear();
        stopInertia();
      }
      const ctl = ctlOf(e.target);
      const { editable, prefs, fingerDraws } = o.current;

      if (e.pointerType === 'touch') {
        if (penIds.size) return; // Handballen-Ablehnung
        const fingerCanDraw = editable && fingerDraws.current && !penSeen;
        if (!ctl && touches.size === 0 && !g) return; // Lücke zwischen den Seiten: nativ scrollen
        if (g && byTouch) {
          // Zweiter Finger: angefangene Geste (gleich welches Werkzeug) verwerfen, beide Finger navigieren (Zoom).
          touches.set(g.id, at);
          abort();
          navDown(e);
          return;
        }
        if (!fingerCanDraw || touches.size > 0) {
          navDown(e);
          return;
        }
      } else if (!editable) {
        if (e.pointerType === 'pen' && ctl) navDown(e);
        return;
      }
      if (!ctl || g) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      stopInertia();
      el.closest<HTMLElement>('.ik-root')?.focus({ preventScroll: true });
      o.current.onActivePage(ctl.id);

      const p = prefs.current;
      const penEraser = e.pointerType === 'pen' && ((e.buttons & 32) !== 0 || e.button === 5);
      const tool = penEraser ? 'eraser' : p.tool;
      const touch = e.pointerType === 'touch';
      byTouch = touch;
      at = { x: e.clientX, y: e.clientY };
      const [x, y] = toPage(ctl, e.clientX, e.clientY);
      try {
        (e.target as Element).setPointerCapture(e.pointerId);
      } catch {
        /* Zeiger schon weg */
      }
      if (e.pointerType !== 'mouse') e.preventDefault(); // Maus: Klick soll offene Menüs schließen

      if (tool === 'pen' || tool === 'highlighter') startDraw(e, ctl, touch, false);
      else if (tool === 'shape') startDraw(e, ctl, touch, true);
      else if (tool === 'eraser') {
        const r = ERASER_SIZES.includes(p.eraserSize) ? p.eraserSize : 6;
        const gs: Gesture = { kind: 'erase', id: e.pointerId, ctl, session: new EraseSession(ctl.page.strokes, p.eraserMode), last: [x, y], r };
        g = gs;
        eraseTo(gs, x, y);
      } else if (tool === 'laser') {
        g = { kind: 'laser', id: e.pointerId, ctl };
        ctl.scene.laser.push({ x, y, t: performance.now() });
        ctl.invalidate();
      } else if (tool === 'lasso') {
        const box = selectionBox(ctl);
        const cs = ctl.cssScale();
        const hnd = box && hitHandle(box, x, y, 16 / cs);
        if (box && hnd) {
          g = { kind: 'scale', id: e.pointerId, ctl, anchor: hnd.anchor, d0: Math.max(1, Math.hypot(hnd.at[0] - hnd.anchor[0], hnd.at[1] - hnd.anchor[1])) };
        } else if (box && inBox(box, x, y)) {
          g = { kind: 'move', id: e.pointerId, ctl, sx: x, sy: y };
        } else {
          if (o.current.sel.current) o.current.setSel(null);
          g = { kind: 'lasso', id: e.pointerId, ctl, poly: [x, y] };
          ctl.scene.lasso = g.poly;
          ctl.invalidate();
        }
      }
    }

    function onMove(e: PointerEvent) {
      if (touches.has(e.pointerId) && !(g && g.id === e.pointerId)) {
        e.preventDefault();
        navMove(e);
        return;
      }
      const gs = g;
      if (gs && gs.id === e.pointerId) {
        // Das Loslassen kam nie an (z. B. Kontextmenü, Strg-Klick am Mac): Geste jetzt beenden.
        if (e.pointerType === 'mouse' && e.buttons === 0) return finish(e, false);
        at = { x: e.clientX, y: e.clientY };
        const [x, y] = toPage(gs.ctl, e.clientX, e.clientY);
        switch (gs.kind) {
          case 'draw':
            moveDraw(gs, e);
            break;
          case 'erase':
            eraseTo(gs, x, y);
            break;
          case 'lasso':
            gs.poly.push(x, y);
            gs.ctl.scene.lasso = gs.poly;
            gs.ctl.invalidate();
            break;
          case 'move':
            dragSel(gs.ctl, { dx: x - gs.sx, dy: y - gs.sy, s: 1, ox: 0, oy: 0 });
            break;
          case 'scale': {
            const s = Math.max(0.1, Math.min(10, Math.hypot(x - gs.anchor[0], y - gs.anchor[1]) / gs.d0));
            dragSel(gs.ctl, { dx: 0, dy: 0, s, ox: gs.anchor[0], oy: gs.anchor[1] });
            break;
          }
          case 'laser': {
            const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
            for (const ev of list.length ? list : [e]) {
              const [lx, ly] = toPage(gs.ctl, ev.clientX, ev.clientY);
              gs.ctl.scene.laser.push({ x: lx, y: ly, t: performance.now() });
            }
            gs.ctl.invalidate();
            break;
          }
        }
        return;
      }
      // Schweben (Maus/Stift ohne Druck): Radierer-Zeiger
      if (!g && (e.pointerType === 'mouse' || e.pointerType === 'pen') && o.current.prefs.current.tool === 'eraser' && o.current.editable) {
        const ctl = ctlOf(e.target);
        if (hover && hover !== ctl) {
          hover.scene.cursor = null;
          hover.invalidate();
        }
        hover = ctl;
        if (ctl) {
          const [x, y] = toPage(ctl, e.clientX, e.clientY);
          ctl.scene.cursor = { x, y, r: o.current.prefs.current.eraserSize };
          ctl.invalidate();
        }
      } else if (hover && o.current.prefs.current.tool !== 'eraser') {
        hover.scene.cursor = null;
        hover.invalidate();
        hover = null;
      }
    }

    function finish(e: PointerEvent, cancelled: boolean) {
      if (e.pointerType === 'pen') penIds.delete(e.pointerId);
      if (touches.has(e.pointerId)) navUp(e);
      const gs = g;
      if (!gs || gs.id !== e.pointerId) return;
      g = null;
      switch (gs.kind) {
        case 'draw':
          commitStroke(gs, !(cancelled && gs.touch));
          break;
        case 'erase': {
          gs.ctl.scene.cursor = e.pointerType === 'touch' ? null : gs.ctl.scene.cursor;
          const map = new Map(gs.session.changed);
          if (!map.size || !replaceStrokes(o.current.ink, pageIndex(gs.ctl), map)) {
            gs.ctl.view = null;
            gs.ctl.invalidateInk();
          }
          gs.ctl.invalidate();
          break;
        }
        case 'lasso':
          endLasso(gs);
          break;
        case 'move':
        case 'scale':
          endDrag(gs.ctl);
          break;
        case 'laser':
          gs.ctl.invalidate();
          break;
      }
    }

    const onUp = (e: PointerEvent) => finish(e, false);
    const onCancel = (e: PointerEvent) => finish(e, true);
    const onLeave = () => {
      if (hover) {
        hover.scene.cursor = null;
        hover.invalidate();
        hover = null;
      }
    };

    // Strg/Cmd + Mausrad bzw. Trackpad-Pinch (Chromium meldet ihn als Rad mit ctrlKey)
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      o.current.zoomBy(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01)), e.clientX, e.clientY);
    };
    // Safari (macOS): Trackpad-Pinch kommt als Gesten-Ereignis
    let gestureLast = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureLast = 1;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale: number; clientX: number; clientY: number };
      o.current.zoomBy(ge.scale / gestureLast, ge.clientX, ge.clientY);
      gestureLast = ge.scale;
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    // Am Fenster: Ein Stift, der außerhalb losgelassen wird, gälte sonst weiter als aufgelegt und sperrte den Finger.
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      stopInertia();
      if (g?.kind === 'draw') window.clearTimeout(g.timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Optionen kommen über `o`
  }, [opts.scroll]);
}
