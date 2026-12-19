/**
 * Handschrift-Editor: Leiste, Seitenliste (scrollbar, zoombar), Seitenübersicht.
 * Alle Änderungen laufen über `../ops` (je Geste eine Transaktion = ein Rückgängig-Schritt;
 * Rückgängig/Wiederholen: `editor.commands.undo()/redo()`, wie im Folien-Editor – mit Sync übernimmt das Yjs).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useIsMobile } from '@/hooks/useMedia';
import { pageDims, type InkStroke } from '../model';
import { addPageAfter, addStrokes, deleteStrokes, replaceStrokes, useInk, type InkRef } from '../ops';
import { Icon } from '@/ui/Icon';
import { cloneStrokes, clipboard } from './lasso';
import { unionBounds, type Registry } from './pageCtl';
import { PageRail } from './PageRail';
import { PageView, type SelectionActions } from './PageView';
import { Toolbar } from './Toolbar';
import { usePrefs, useFingerDraws, type ToolId } from './toolState';
import { useInkInput, type Sel } from './useInkInput';

export interface InkWorkspaceProps {
  ink: InkRef;
  readOnly?: boolean;
  /** Notiztitel, für Dateinamen beim Export. */
  title?: string;
  /** Gesetzt = Vollbild-Fenster im Text: „Fertig“-Knopf in der Leiste, Arbeitsfläche füllt das Fenster. */
  onClose?: () => void;
}

const RAIL_KEY = 'mitschrift.ink.rail';
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const KEY_TOOLS: Record<string, ToolId> = { p: 'pen', h: 'highlighter', e: 'eraser', l: 'lasso', s: 'shape', o: 'laser' };

export function InkWorkspace(props: InkWorkspaceProps) {
  const doc = useInk(props.ink);
  if (!doc || !doc.pages.length) return <div className="ik-root ik-empty">Diese Handschrift ist leer oder nicht mehr vorhanden.</div>;
  return <Workspace {...props} />;
}

function Workspace({ ink, readOnly, title = '', onClose }: InkWorkspaceProps) {
  const doc = useInk(ink)!;
  const mobile = useIsMobile();
  const editable = !readOnly && ink.editor.isEditable;
  const [prefs, update, prefsRef] = usePrefs();
  const [fingerDraws, setFingerDraws, fingerRef] = useFingerDraws();
  const docRef = useRef(doc);
  docRef.current = doc;

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const registry = useRef<Registry>(new Map()).current;
  const pageEls = useRef(new Map<string, HTMLElement>()).current;
  const closeMenuRef = useRef<(() => void) | null>(null);

  const [railOpen, setRailOpen] = useState(() => {
    try {
      const v = localStorage.getItem(RAIL_KEY);
      if (v !== null) return v === '1';
    } catch {
      /* ignorieren */
    }
    return typeof window !== 'undefined' && window.innerWidth > 1000;
  });
  const toggleRail = () =>
    setRailOpen((o) => {
      try {
        localStorage.setItem(RAIL_KEY, o ? '0' : '1');
      } catch {
        /* ignorieren */
      }
      return !o;
    });

  /* ------------------------------------------------ Zoom (Skala als CSS-Variable, kein Render je Pinch-Schritt) */

  const [fit, setFit] = useState(1);
  const fitRef = useRef(1);
  const zoomRef = useRef(1);
  const [zoomShown, setZoomShown] = useState(1); // verzögert: für Anzeige und scharfes Neuzeichnen
  const rasterTimer = useRef(0);
  const maxW = useMemo(() => Math.max(...doc.pages.map((p) => pageDims(p).w)), [doc.pages]);
  const pad = mobile ? 8 : 28;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const f = clamp((el.clientWidth - 2 * pad) / maxW, 0.2, 1.6);
      fitRef.current = f;
      setFit(f);
      el.style.setProperty('--ik-s', String(f * zoomRef.current));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxW, pad]);

  const zoomBy = useCallback((factor: number, ax: number, ay: number, bx = ax, by = ay) => {
    const el = scrollRef.current;
    if (!el) return;
    const target = (document.elementFromPoint(ax, ay)?.closest('.ik-page') as HTMLElement | null) ?? pagesRef.current;
    if (!target) return;
    const r0 = target.getBoundingClientRect();
    const fx = (ax - r0.left) / (r0.width || 1);
    const fy = (ay - r0.top) / (r0.height || 1);
    zoomRef.current = clamp(zoomRef.current * factor, MIN_ZOOM, MAX_ZOOM);
    el.style.setProperty('--ik-s', String(fitRef.current * zoomRef.current));
    const r1 = target.getBoundingClientRect();
    el.scrollLeft += r1.left + fx * r1.width - bx;
    el.scrollTop += r1.top + fy * r1.height - by;
    window.clearTimeout(rasterTimer.current);
    rasterTimer.current = window.setTimeout(() => setZoomShown(zoomRef.current), 200);
  }, []);
  useEffect(() => () => window.clearTimeout(rasterTimer.current), []);
  const zoomTo = useCallback(
    (z: number) => {
      const r = scrollRef.current?.getBoundingClientRect();
      if (r) zoomBy(z / zoomRef.current, r.left + r.width / 2, r.top + r.height / 2);
    },
    [zoomBy],
  );

  /* ------------------------------------------------ Aktive Seite */

  const [activeId, setActiveId] = useState(doc.pages[0].id);
  const activeIdx = Math.max(0, doc.pages.findIndex((p) => p.id === activeId));
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const find = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const mid = r.top + r.height * 0.4;
      let best: string | null = null;
      let bestD = Infinity;
      pageEls.forEach((pe, id) => {
        const b = pe.getBoundingClientRect();
        const d = mid < b.top ? b.top - mid : mid > b.bottom ? mid - b.bottom : 0;
        if (d < bestD) {
          bestD = d;
          best = id;
        }
      });
      if (best) setActiveId((cur) => (cur === best ? cur : best!));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(find);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [pageEls]);

  const onPageRef = useCallback(
    (id: string, el: HTMLElement | null) => {
      if (el) pageEls.set(id, el);
      else pageEls.delete(id);
    },
    [pageEls],
  );
  const goto = useCallback(
    (i: number) => {
      const p = docRef.current.pages[i];
      const sc = scrollRef.current;
      const el = p && pageEls.get(p.id);
      if (!sc || !el) return;
      sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 12, behavior: 'smooth' });
      setActiveId(p.id);
      if (mobile) setRailOpen(false);
    },
    [pageEls, mobile],
  );

  // Nach „Neue Seite“ dorthin springen.
  const pageCount = useRef(doc.pages.length);
  const wantJump = useRef(false);
  useEffect(() => {
    if (wantJump.current && doc.pages.length > pageCount.current) goto(doc.pages.length - 1);
    wantJump.current = false;
    pageCount.current = doc.pages.length;
  }, [doc.pages.length, goto]);
  const addPage = () => {
    wantJump.current = true;
    if (!addPageAfter(ink, doc.pages.length - 1)) wantJump.current = false;
  };

  /* ------------------------------------------------ Lasso-Auswahl */

  const [sel, setSelState] = useState<Sel | null>(null);
  const selRef = useRef<Sel | null>(null);
  const setSel = useCallback((s: Sel | null) => {
    selRef.current = s;
    setSelState(s);
  }, []);
  useEffect(() => {
    if (prefs.tool !== 'lasso' && selRef.current) setSel(null);
  }, [prefs.tool, setSel]);

  const selStrokes = useCallback((): { pi: number; strokes: InkStroke[] } | null => {
    const s = selRef.current;
    if (!s) return null;
    const pi = docRef.current.pages.findIndex((p) => p.id === s.pageId);
    if (pi < 0) return null;
    const ids = new Set(s.ids);
    return { pi, strokes: docRef.current.pages[pi].strokes.filter((x) => ids.has(x.id)) };
  }, []);

  const actions = useMemo<SelectionActions>(
    () => ({
      recolor(color) {
        const c = selStrokes();
        if (c?.strokes.length) replaceStrokes(ink, c.pi, new Map(c.strokes.map((s) => [s.id, [{ ...s, color }]])));
      },
      duplicate() {
        const c = selStrokes();
        if (!c?.strokes.length) return;
        const copies = cloneStrokes(c.strokes, 14, 14);
        if (addStrokes(ink, c.pi, copies)) setSel({ pageId: docRef.current.pages[c.pi].id, ids: copies.map((s) => s.id) });
      },
      copy() {
        const c = selStrokes();
        if (c?.strokes.length) clipboard.set(c.strokes);
      },
      remove() {
        const c = selStrokes();
        if (!c) return;
        deleteStrokes(ink, c.pi, c.strokes.map((s) => s.id));
        setSel(null);
      },
    }),
    [ink, selStrokes, setSel],
  );

  const pasteHere = useCallback(() => {
    const clip = clipboard.get();
    const pi = Math.max(0, docRef.current.pages.findIndex((p) => p.id === activeIdRef.current));
    const page = docRef.current.pages[pi];
    if (!clip.length || !page) return;
    const box = unionBounds(clip, 0);
    const { w, h } = pageDims(page);
    let dx = 14;
    let dy = 14;
    if (box) {
      dx = clamp(dx, -box.x, w - box.x - box.w);
      dy = clamp(dy, -box.y, h - box.y - box.h);
    }
    const copies = cloneStrokes(clip, dx, dy);
    if (addStrokes(ink, pi, copies)) setSel({ pageId: page.id, ids: copies.map((s) => s.id) });
  }, [ink, setSel]);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  /* ------------------------------------------------ Eingabe + Tastatur */

  useInkInput({
    ink,
    editable,
    scroll: scrollRef,
    registry,
    prefs: prefsRef,
    fingerDraws: fingerRef,
    doc: docRef,
    sel: selRef,
    setSel,
    zoomBy,
    onActivePage: (id) => {
      activeIdRef.current = id;
      setActiveId((c) => (c === id ? c : id));
      closeMenuRef.current?.();
    },
  });

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('input,textarea,select,[contenteditable="true"]')) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (mod && !e.altKey && k === 'z' && editable) {
      done();
      if (e.shiftKey) ink.editor.commands.redo();
      else ink.editor.commands.undo();
    } else if (mod && k === 'y' && editable) {
      done();
      ink.editor.commands.redo();
    } else if (mod && k === 'c' && selRef.current) {
      done();
      actions.copy();
    } else if (mod && k === 'v' && editable && clipboard.get().length) {
      done();
      pasteHere();
    } else if (mod && (k === '+' || k === '=')) {
      done();
      zoomTo(zoomRef.current * 1.25);
    } else if (mod && k === '-') {
      done();
      zoomTo(zoomRef.current / 1.25);
    } else if (mod && k === '0') {
      done();
      zoomTo(1);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selRef.current && editable) {
      done();
      actions.remove();
    } else if (e.key === 'Escape' && selRef.current) {
      e.preventDefault(); // Auswahl aufgehoben – das Fenster bleibt offen
      done();
      setSel(null);
    } else if (!mod && !e.altKey && editable && KEY_TOOLS[k]) {
      done();
      update({ tool: KEY_TOOLS[k] });
    }
  };

  const title0 = title || 'Handschrift';
  return (
    <div ref={rootRef} className={`ik-root${railOpen ? ' has-rail' : ''}${onClose ? ' is-window' : ''}`} tabIndex={-1} onKeyDown={onKeyDown} data-tool={prefs.tool}>
      <Toolbar
        ink={ink}
        doc={doc}
        prefs={prefs}
        update={update}
        editable={editable}
        fingerDraws={fingerDraws}
        setFingerDraws={setFingerDraws}
        railOpen={railOpen}
        toggleRail={toggleRail}
        pageIndex={activeIdx}
        title={title0}
        zoom={zoomShown}
        zoomTo={zoomTo}
        pasteHere={pasteHere}
        closeMenuRef={closeMenuRef}
        onClose={onClose}
      />
      <div className="ik-body">
        {railOpen && <PageRail doc={doc} ink={ink} activeIndex={activeIdx} editable={editable} onGoto={goto} onClose={toggleRail} />}
        {railOpen && mobile && <button type="button" className="ik-scrim" aria-label="Seitenübersicht schließen" onClick={toggleRail} />}
        <div ref={scrollRef} className={`ik-scroll${editable ? '' : ' is-readonly'}`} data-tool={prefs.tool}>
          <div ref={pagesRef} className="ik-pages" style={{ ['--ik-pad' as string]: `${pad}px` }}>
            {doc.pages.map((p, i) => (
              <PageView
                key={p.id}
                page={p}
                index={i}
                total={doc.pages.length}
                rasterScale={fit * zoomShown}
                registry={registry}
                scrollRoot={scrollRef}
                selected={editable && sel?.pageId === p.id ? sel.ids : null}
                actions={editable && sel?.pageId === p.id && prefs.tool === 'lasso' ? actions : null}
                onPageRef={onPageRef}
              />
            ))}
            {editable && (
              <button type="button" className="ik-addpage" onClick={addPage}>
                <Icon name="plus" />
                <span>Seite</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
