/** Arbeitsfläche: Folie, Auswahl, Ziehen, Skalieren, Drehen, Hilfslinien, Textbearbeitung. */
import { useIsShort } from '@/hooks/useMedia';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { showContextMenu, CTX_SEP, type CtxEntry } from '@/ui/contextMenu';
import { imageFiles, storeImageFile } from '@/editor/image/files';
import { SlideView } from '../render/SlideView';
import { SLIDE_H, boundsOf, newId, slideWidth, snapBox, type Box, type SlideElement, type TextElement, type ShapeElement } from '../model';
import { updateElements, updateSlide } from '../ops';
import { HANDLES, LINE_HANDLES, clamp, hitElement, intersects, isLine, rectOf, resizeGeo, rotatedBounds, scaleInto, type Geo, type Handle } from './geometry';
import { makeActions } from './actions';
import { TextEditor } from './TextEditor';
import { usePE } from './ui';
import { haptic } from '@/platform/haptic';

const geoOf = (e: SlideElement): Geo => ({ x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation });

type Drag =
  | { kind: 'move'; pointer: number; start: { x: number; y: number }; ids: string[]; origs: Map<string, Geo>; dup: boolean; moved: boolean; cur: Map<string, Geo>; hitId?: string; reduce: boolean; snap?: string }
  | { kind: 'resize'; pointer: number; start: { x: number; y: number }; handle: Handle; ids: string[]; origs: Map<string, Geo>; moved: boolean; cur: Map<string, Geo> }
  | { kind: 'rotate'; pointer: number; start: { x: number; y: number }; id: string; orig: Geo; a0: number; moved: boolean; cur: Map<string, Geo> }
  | { kind: 'marquee'; pointer: number; start: { x: number; y: number }; base: string[]; moved: boolean };

interface Preview {
  geos: Map<string, Geo>;
  guides: { x: number[]; y: number[] };
  marquee?: Box;
}

const HPOS: Record<Handle, [number, number]> = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] };

export function Stage({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  const pe = usePE();
  const { deck, slide, theme, selected, selection, editingId, editable } = pe;
  const W = slideWidth(deck.aspect);
  const hostRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const dragRef = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const act = makeActions(pe);
  const actRef = useRef(act);
  actRef.current = act;
  const peRef = useRef(pe);
  peRef.current = pe;

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const read = () => setSize({ w: host.clientWidth, h: host.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  const short = useIsShort();
  const pad = pe.mobile || short ? 12 : 36;
  const fit = Math.max(0.03, Math.min((size.w - 2 * pad) / W, (size.h - 2 * pad) / SLIDE_H));
  const scale = fit * zoom;
  const width = W * scale;
  const u = 1 / scale;

  // Strg+Mausrad / Pinch zoomt.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      onZoom(clamp(zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01)), 0.5, 4));
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [zoom, onZoom]);

  // Abbruch bei Folienwechsel.
  useEffect(() => {
    dragRef.current = null;
    setPreview(null);
  }, [slide.id]);

  const editing = editingId ? slide.data.elements.find((e) => e.id === editingId && (e.type === 'text' || e.type === 'shape')) : undefined;

  const viewData = useMemo(() => {
    if (!preview?.geos.size && !editing) return slide.data;
    return {
      ...slide.data,
      elements: slide.data.elements.map((el) => {
        const g = preview?.geos.get(el.id);
        const moved = g ? ({ ...el, x: g.x, y: g.y, w: g.w, h: g.h, rotation: g.rotation } as SlideElement) : el;
        return el.id === editing?.id && el.type === 'shape' ? ({ ...moved, doc: undefined } as SlideElement) : moved;
      }),
    };
  }, [slide.data, preview, editing]);
  const hidden = useMemo(() => (editing && editing.type === 'text' ? new Set([editing.id]) : undefined), [editing]);

  const toUnits = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * SLIDE_H };
  };

  const hitAt = (p: { x: number; y: number }): SlideElement | null => {
    const els = slide.data.elements;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      const tol = isLine(el) ? Math.max(12 * u, ((el as ShapeElement).stroke.width || 4) / 2 + 4) : 3 * u;
      if (hitElement(el, p, tol)) return el;
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as Element;
    if (target.closest('.pe-editing')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    hostRef.current?.focus({ preventScroll: true });
    if (editingId) pe.commitEdit();
    if (!editable) return;
    const p = toUnits(e);
    const wrap = wrapRef.current!;
    const handleEl = target.closest('[data-handle]') as HTMLElement | null;
    const lockedAny = selected.some((x) => x.locked);

    if (handleEl && !lockedAny) {
      const h = handleEl.dataset.handle as Handle | 'rotate';
      wrap.setPointerCapture(e.pointerId);
      if (h === 'rotate' && selected.length === 1) {
        const el = selected[0];
        const c = { x: el.x + el.w / 2, y: el.y + el.h / 2 };
        const a0 = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
        dragRef.current = { kind: 'rotate', pointer: e.pointerId, start: p, id: el.id, orig: geoOf(el), a0, moved: false, cur: new Map() };
      } else if (h !== 'rotate') {
        dragRef.current = { kind: 'resize', pointer: e.pointerId, start: p, handle: h, ids: selected.map((x) => x.id), origs: new Map(selected.map((x) => [x.id, geoOf(x)])), moved: false, cur: new Map() };
      }
      return;
    }

    const hit = hitAt(p);
    if (hit) {
      let ids = selection;
      let reduce = false;
      if (e.shiftKey) {
        ids = selection.includes(hit.id) ? selection.filter((i) => i !== hit.id) : [...selection, hit.id];
        pe.setSelection(ids);
        if (!ids.includes(hit.id)) return;
      } else if (!selection.includes(hit.id)) {
        ids = [hit.id];
        pe.setSelection(ids);
      } else reduce = selection.length > 1;
      const els = slide.data.elements.filter((x) => ids.includes(x.id) && !x.locked);
      if (!els.length) return;
      wrap.setPointerCapture(e.pointerId);
      dragRef.current = { kind: 'move', pointer: e.pointerId, start: p, ids: els.map((x) => x.id), origs: new Map(els.map((x) => [x.id, geoOf(x)])), dup: e.altKey, moved: false, cur: new Map(), hitId: hit.id, reduce };
      return;
    }
    // Leere Fläche: Auswahlrechteck.
    if (!e.shiftKey) pe.setSelection([]);
    wrap.setPointerCapture(e.pointerId);
    dragRef.current = { kind: 'marquee', pointer: e.pointerId, start: p, base: e.shiftKey ? selection : [], moved: false };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = toUnits(e);
    const dx = p.x - d.start.x;
    const dy = p.y - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) * scale < 3) return;
    d.moved = true;

    if (d.kind === 'move') {
      let mx = dx;
      let my = dy;
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (my = 0) : (mx = 0);
      const group = boundsOf([...d.origs.values()].map(rotatedBounds))!;
      let guides: Preview['guides'] = { x: [], y: [] };
      if (!e.metaKey && !e.ctrlKey) {
        const others = slide.data.elements.filter((x) => !d.ids.includes(x.id)).map(rotatedBounds);
        const s = snapBox({ x: group.x + mx, y: group.y + my, w: group.w, h: group.h }, others, W, 8 * u);
        mx += s.dx;
        my += s.dy;
        guides = s.guides;
      }
      // Ein Tick, sobald eine neue Hilfslinie greift – nicht beim Lösen.
      const key = `${guides.x}|${guides.y}`;
      if (key !== d.snap && guides.x.length + guides.y.length) haptic();
      d.snap = key;
      d.cur = new Map([...d.origs].map(([id, g]) => [id, { ...g, x: g.x + mx, y: g.y + my }]));
      setPreview({ geos: d.cur, guides });
    } else if (d.kind === 'resize') {
      const line = d.ids.length === 1 && isLine(slide.data.elements.find((x) => x.id === d.ids[0])!);
      if (d.ids.length === 1) {
        const el = slide.data.elements.find((x) => x.id === d.ids[0])!;
        const keep = el.type === 'image' ? !e.shiftKey : e.shiftKey;
        d.cur = new Map([[el.id, resizeGeo(d.origs.get(el.id)!, d.handle, dx, dy, { keepAspect: keep, line })]]);
      } else {
        const list = [...d.origs].map(([id, g]) => ({ id, ...g }));
        const gb = boundsOf(list)!;
        const g = resizeGeo({ ...gb, rotation: 0 }, d.handle, dx, dy, { keepAspect: e.shiftKey });
        const scaled = scaleInto(list.map(({ id: _id, ...rest }) => rest), gb, g);
        d.cur = new Map(list.map((it, i) => [it.id, scaled[i]]));
      }
      setPreview({ geos: d.cur, guides: { x: [], y: [] } });
    } else if (d.kind === 'rotate') {
      const c = { x: d.orig.x + d.orig.w / 2, y: d.orig.y + d.orig.h / 2 };
      const a = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
      let r = d.orig.rotation + (a - d.a0);
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      else {
        const q = Math.round(r / 90) * 90;
        if (Math.abs(r - q) < 3) r = q;
      }
      r = ((Math.round(r) % 360) + 360) % 360;
      if (r !== (d.cur.get(d.id)?.rotation ?? d.orig.rotation) && (e.shiftKey || r % 90 === 0)) haptic();
      d.cur = new Map([[d.id, { ...d.orig, rotation: r }]]);
      setPreview({ geos: d.cur, guides: { x: [], y: [] } });
    } else {
      const rect = rectOf(d.start, p);
      const hits = slide.data.elements.filter((x) => intersects(rect, rotatedBounds(x))).map((x) => x.id);
      pe.setSelection([...new Set([...d.base, ...hits])]);
      setPreview({ geos: new Map(), guides: { x: [], y: [] }, marquee: rect });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointer !== e.pointerId) return;
    dragRef.current = null;
    try {
      wrapRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* schon freigegeben */
    }
    setPreview(null);
    if (d.kind === 'marquee') return;
    if (!d.moved) {
      if (d.kind === 'move' && d.reduce && d.hitId) pe.setSelection([d.hitId]);
      return;
    }
    const cur = d.cur;
    if (!cur.size) return;
    const r = (n: number) => Math.round(n * 10) / 10;
    if (d.kind === 'move' && d.dup) {
      const clones = slide.data.elements
        .filter((x) => cur.has(x.id))
        .map((x) => {
          const g = cur.get(x.id)!;
          return { ...structuredClone(x), id: newId(), x: r(g.x), y: r(g.y) } as SlideElement;
        });
      updateSlide(pe.ref, pe.index, (data) => ({ ...data, elements: [...data.elements, ...clones] }));
      pe.setSelection(clones.map((x) => x.id));
      return;
    }
    updateElements(pe.ref, pe.index, [...cur.keys()], (el) => {
      const g = cur.get(el.id)!;
      return d.kind === 'rotate' ? { rotation: g.rotation } : { x: r(g.x), y: r(g.y), w: r(g.w), h: r(g.h), rotation: g.rotation };
    });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!editable || (e.target as Element).closest('.pe-editing')) return;
    const hit = hitAt(toUnits(e));
    if (hit && (hit.type === 'text' || hit.type === 'shape') && !hit.locked) {
      pe.setSelection([hit.id]);
      pe.startEdit(hit.id);
    }
  };

  const onContextMenu = (e: React.MouseEvent) => {
    if (!editable || (e.target as Element).closest('.pe-editing')) return;
    const hit = hitAt(toUnits(e));
    if (hit && !selection.includes(hit.id)) pe.setSelection([hit.id]);
    const A = () => actRef.current;
    const has = !!hit || selection.length > 0;
    const entries: CtxEntry[] = has
      ? [
          { label: 'Ausschneiden', shortcut: '⌘X', action: () => A().cut() },
          { label: 'Kopieren', shortcut: '⌘C', action: () => A().copy() },
          { label: 'Einsetzen', shortcut: '⌘V', action: () => void navigator.clipboard?.readText().then((t) => A().paste(t)).catch(() => A().paste()) },
          { label: 'Duplizieren', shortcut: '⌘D', action: () => A().duplicate() },
          CTX_SEP,
          { label: 'Ganz nach vorne', shortcut: '⌥⌘]', action: () => A().order('front') },
          { label: 'Nach vorne', shortcut: '⌘]', action: () => A().order('forward') },
          { label: 'Nach hinten', shortcut: '⌘[', action: () => A().order('backward') },
          { label: 'Ganz nach hinten', shortcut: '⌥⌘[', action: () => A().order('back') },
          CTX_SEP,
          { label: (hit ?? selected[0])?.locked ? 'Entsperren' : 'Sperren', action: () => A().toggleLock() },
          { label: 'Löschen', shortcut: '⌫', danger: true, action: () => A().remove() },
        ]
      : [
          { label: 'Einsetzen', shortcut: '⌘V', action: () => void navigator.clipboard?.readText().then((t) => A().paste(t)).catch(() => A().paste()) },
          { label: 'Alles auswählen', shortcut: '⌘A', action: () => A().selectAll() },
        ];
    showContextMenu(e, entries);
  };

  const onDrop = async (e: React.DragEvent) => {
    const files = imageFiles(e.dataTransfer);
    if (!files.length || !editable) return;
    e.preventDefault();
    for (const f of files) pe.insertImage((await storeImageFile(f)).src);
  };

  /* ---------------------------------------------------------------- Overlay */

  const cur = (el: SlideElement): Geo => preview?.geos.get(el.id) ?? geoOf(el);
  const showSel = editable && !editingId;
  const single = selected.length === 1 ? selected[0] : null;
  const anyLocked = selected.some((x) => x.locked);
  const handleStyle = { width: 10 * u, height: 10 * u, marginLeft: -5 * u, marginTop: -5 * u, borderWidth: 1.5 * u };
  const group = selected.length > 1 ? boundsOf(selected.map((x) => rotatedBounds(cur(x)))) : null;
  const multiGroupRaw = selected.length > 1 ? boundsOf(selected.map((x) => cur(x))) : null;

  const handlesFor = (list: Handle[], withRotate: boolean) => (
    <>
      {list.map((h) => (
        <i key={h} data-handle={h} className={`pe-handle pe-h-${h}`} style={{ ...handleStyle, left: `${HPOS[h][0]}%`, top: `${HPOS[h][1]}%` }} />
      ))}
      {withRotate && (
        <>
          <b className="pe-rot-stem" style={{ height: 24 * u, width: u, top: -24 * u }} />
          <i data-handle="rotate" className="pe-handle pe-rot" style={{ ...handleStyle, left: '50%', top: -24 * u }} />
        </>
      )}
    </>
  );

  const overlay = (
    <div className="pe-layer" style={{ width: W, height: SLIDE_H, transform: `scale(${scale})` }}>
      {editing && <TextEditor key={editing.id} el={editing as TextElement | ShapeElement} theme={theme} initialChar={pe.editingChar()} onEditor={pe.setTextEditor} onCommit={(doc) => pe.finishEdit(editing.id, doc)} />}
      {showSel &&
        selected.map((el) => {
          const g = cur(el);
          const line = isLine(el);
          return (
            <div key={el.id} className={`pe-sel${single ? '' : ' is-thin'}${line ? ' is-line' : ''}${el.locked ? ' is-locked' : ''}`} style={{ left: g.x, top: g.y, width: g.w, height: Math.max(g.h, 0), transform: g.rotation ? `rotate(${g.rotation}deg)` : undefined, outlineWidth: (single ? 2 : 1.5) * u }}>
              {single && !anyLocked && handlesFor(line ? LINE_HANDLES : HANDLES, true)}
            </div>
          );
        })}
      {showSel && group && multiGroupRaw && (
        <div className="pe-sel is-group" style={{ left: group.x, top: group.y, width: group.w, height: group.h, outlineWidth: 1.5 * u }}>
          {!anyLocked && handlesFor(HANDLES, false)}
        </div>
      )}
      {preview?.guides.x.map((x) => <b key={`x${x}`} className="pe-guide" style={{ left: x, top: 0, width: u, height: SLIDE_H }} />)}
      {preview?.guides.y.map((y) => <b key={`y${y}`} className="pe-guide" style={{ left: 0, top: y, width: W, height: u }} />)}
      {preview?.marquee && <b className="pe-marquee" style={{ left: preview.marquee.x, top: preview.marquee.y, width: preview.marquee.w, height: preview.marquee.h, borderWidth: u }} />}
    </div>
  );

  return (
    <div className="pe-stage" ref={hostRef} tabIndex={0} aria-label="Folie bearbeiten" data-stage="">
      <div className="pe-stage-inner" style={{ padding: pad }}>
        <div
          ref={wrapRef}
          className="pe-slide-wrap"
          style={{ width, height: (width * SLIDE_H) / W }}
          onMouseDown={(e) => {
            if (!(e.target as Element).closest('.pe-editing')) e.preventDefault();
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onDragOver={(e) => e.dataTransfer.types.includes('Files') && editable && e.preventDefault()}
          onDrop={onDrop}
        >
          <SlideView data={viewData} theme={theme} aspect={deck.aspect} width={width} mode="edit" hidden={hidden} />
          {overlay}
        </div>
      </div>
    </div>
  );
}
