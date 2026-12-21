/**
 * Handschrift-Editor: Leiste, Seitenliste (scrollbar, zoombar), Seitenübersicht.
 * Alle Änderungen laufen über `../ops` (je Geste eine Transaktion = ein Rückgängig-Schritt;
 * Rückgängig/Wiederholen: `editor.commands.undo()/redo()`, wie im Folien-Editor – mit Sync übernimmt das Yjs).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { OVERLAY_QUERY, SHORT_QUERY, useIsMobile } from '@/hooks/useMedia';
import { useEditable } from '@/editor/useEditable';
import { activateCanvasZoom, createCanvasZoom, useCanvasZoom, type CanvasZoom } from '@/app/docZoom';
import { InspectorSlot } from '@/blocks/workspace/InspectorSlot';
import { useCanvasHistory } from '@/blocks/workspace/history';
import { Icon } from '@/ui/Icon';
import { pageDims, type InkStroke, type PageTemplate } from '../model';
import { addPageAfter, addStrokes, deleteStrokes, replaceStrokes, useInk, type InkRef } from '../ops';
import { Inspector, type InkTab } from './Inspector';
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
  /** Nur Vollfenster: Titel in der Leiste und für Dateinamen beim Export. */
  title?: string;
  /**
   * Notizseite: Die Informationen erscheinen in der rechten App-Leiste (Element dort; `null`, solange sie zu ist),
   * Zoom, Präsentieren und Export übernimmt die App. Nicht gesetzt (Vollfenster): alles in der eigenen Leiste.
   */
  inspectorHost?: HTMLElement | null;
  /** Zoom der Notizseite (⌘+/⌘−/⌘0, Anzeige in der App-Leiste); ohne ihn führt die Arbeitsfläche einen eigenen. */
  canvasZoom?: CanvasZoom;
  /** Meldet die aktuelle Seite (Index) – für „Präsentieren ab dieser Seite“ und den Export. */
  onActivePage?: (index: number) => void;
  /** Nur Vollfenster: Vorführen ab Seite `from`. */
  onPresent?: (from: number) => void;
  /** Gesetzt = Vollfenster aus einer Textnotiz: „Fertig“ in der Leiste. */
  onClose?: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const KEY_TOOLS: Record<string, ToolId> = { p: 'pen', h: 'highlighter', e: 'eraser', l: 'lasso', s: 'shape', o: 'laser' };

export function InkWorkspace(props: InkWorkspaceProps) {
  const doc = useInk(props.ink);
  if (!doc || !doc.pages.length) return <div className="ws-root ws-empty">Diese Handschrift ist leer oder nicht mehr vorhanden.</div>;
  return <Workspace {...props} />;
}

function Workspace({ ink, readOnly, title = '', inspectorHost, canvasZoom, onActivePage, onPresent, onClose }: InkWorkspaceProps) {
  const noteMode = inspectorHost !== undefined;
  const doc = useInk(ink)!;
  const mobile = useIsMobile();
  const editable = useEditable(ink.editor) && !readOnly;
  const history = useCanvasHistory(ink.editor, !noteMode);
  const [inspectorOpen, setInspectorOpen] = useState(() => !window.matchMedia(`${OVERLAY_QUERY}, ${SHORT_QUERY}`).matches);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState<InkTab>('tool');
  const [prefs, update, prefsRef] = usePrefs();
  const [fingerDraws, setFingerDraws, fingerRef] = useFingerDraws();
  const docRef = useRef(doc);
  docRef.current = doc;

  const scrollRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const registry = useRef<Registry>(new Map()).current;
  const pageEls = useRef(new Map<string, HTMLElement>()).current;
  const closeMenuRef = useRef<(() => void) | null>(null);

  /* ------------------------------------------------ Zoom (Skala als CSS-Variable, kein Render je Pinch-Schritt) */

  const [ownZoom] = useState(createCanvasZoom);
  const zoomStore = canvasZoom ?? ownZoom;
  // Vollfenster: ⌘+/⌘−/⌘0 wirken hier und nicht auf die Textnotiz dahinter.
  useEffect(() => (canvasZoom ? undefined : activateCanvasZoom(ownZoom)), [canvasZoom, ownZoom]);
  const zoomShown = useCanvasZoom(zoomStore); // verzögert: für Anzeige und scharfes Neuzeichnen
  const [fit, setFit] = useState(1);
  const fitRef = useRef(1);
  const zoomRef = useRef(zoomStore.get());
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
    rasterTimer.current = window.setTimeout(() => zoomStore.set(zoomRef.current), 200);
  }, [zoomStore]);
  useEffect(() => () => window.clearTimeout(rasterTimer.current), []);
  const zoomTo = useCallback(
    (z: number) => {
      const r = scrollRef.current?.getBoundingClientRect();
      if (r) zoomBy(z / zoomRef.current, r.left + r.width / 2, r.top + r.height / 2);
    },
    [zoomBy],
  );
  // Zoom von außen (Tastenkürzel, Menü, Anzeige).
  useEffect(() => {
    if (Math.abs(zoomShown - zoomRef.current) > 0.001) zoomTo(zoomShown);
  }, [zoomShown, zoomTo]);

  /* ------------------------------------------------ Aktive Seite */

  const [activeId, setActiveId] = useState(doc.pages[0].id);
  const lastIdx = useRef(0);
  let activeIdx = doc.pages.findIndex((p) => p.id === activeId);
  // Aktive Seite gelöscht (hier, per Rückgängig oder auf einem anderen Gerät): an derselben Stelle bleiben, nicht auf Seite 1.
  if (activeIdx < 0) activeIdx = clamp(lastIdx.current, 0, doc.pages.length - 1);
  const activePageId = doc.pages[activeIdx].id;
  const activeIdRef = useRef(activePageId);
  activeIdRef.current = activePageId;
  useEffect(() => {
    lastIdx.current = activeIdx;
    if (activeId !== activePageId) setActiveId(activePageId);
    onActivePage?.(activeIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onActivePage` meldet nur
  }, [activeIdx, activePageId, activeId]);
  /** Springt gerade zu einer Seite: Das Vorbeirollen an anderen ändert die aktive Seite nicht. */
  const jumping = useRef(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const find = () => {
      raf = 0;
      if (performance.now() < jumping.current) return;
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
      jumping.current = performance.now() + 700;
      const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      sc.scrollTo({ top: sc.scrollTop + el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 12, behavior: calm ? 'auto' : 'smooth' });
      setActiveId(p.id);
    },
    [pageEls],
  );

  // Nach dem Einfügen, Duplizieren oder Verschieben zur Seite springen, sobald sie gezeichnet ist.
  const [jumpTo, setJumpTo] = useState<string | null>(null);
  useEffect(() => {
    if (!jumpTo) return;
    const i = doc.pages.findIndex((p) => p.id === jumpTo);
    if (i < 0) return;
    goto(i);
    setJumpTo(null);
  }, [jumpTo, doc.pages, goto]);
  const addPage = (after: number, template?: PageTemplate) => {
    const id = addPageAfter(ink, after, template ? { template } : {});
    if (id) setJumpTo(id);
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
    // Seitenleiste und Informationen haben eigene Tasten (Entf löscht dort Seiten, nicht die Lasso-Auswahl).
    if (t.closest('input,textarea,select,[contenteditable="true"],.ws-inspector,.b-pop')) return;
    if (t.closest('.ws-rail') && !(e.metaKey || e.ctrlKey)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (mod && !e.altKey && k === 'z' && editable) {
      done();
      if (e.shiftKey) history.redo();
      else history.undo();
    } else if (mod && k === 'y' && editable) {
      done();
      history.redo();
    } else if (mod && k === 'c' && selRef.current) {
      done();
      actions.copy();
    } else if (mod && k === 'v' && editable && clipboard.get().length) {
      done();
      pasteHere();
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

  const inspector = (
    <Inspector tab={tab} setTab={setTab} ink={ink} doc={doc} index={activeIdx} prefs={prefs} update={update} fingerDraws={fingerDraws} setFingerDraws={setFingerDraws} jump={setJumpTo} exportTitle={noteMode ? undefined : title} />
  );
  return (
    <div className={`ws-root ik-root${noteMode ? ' is-embedded' : ''}${mobile ? ' is-mobile' : ''}${editable ? '' : ' is-readonly'}`} tabIndex={-1} onKeyDown={onKeyDown} data-tool={prefs.tool} data-own-keys="">
      <Toolbar
        page={doc.pages[activeIdx]}
        prefs={prefs}
        update={update}
        editable={editable}
        mobile={mobile}
        history={history}
        fingerDraws={fingerDraws}
        setFingerDraws={setFingerDraws}
        addPage={(template) => addPage(activeIdx, template)}
        pasteHere={pasteHere}
        closeMenuRef={closeMenuRef}
        window={
          noteMode
            ? undefined
            : {
                title: title || 'Handschrift',
                zoom: zoomStore,
                inspectorOpen: mobile ? sheetOpen : inspectorOpen,
                toggleInspector: editable ? () => (mobile ? setSheetOpen((v) => !v) : setInspectorOpen((v) => !v)) : undefined,
                onPresent: () => onPresent?.(activeIdx),
                onClose,
              }
        }
      />
      <div className="ws-main">
        <PageRail doc={doc} ink={ink} index={activeIdx} editable={editable} mobile={mobile} onGoto={goto} onJump={setJumpTo} onAdd={(after) => addPage(after)} />
        <div className="ws-center">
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
                <button type="button" className="ik-addpage" onClick={() => addPage(doc.pages.length - 1)}>
                  <Icon name="plus" />
                  <span>Seite</span>
                </button>
              )}
            </div>
          </div>
        </div>
        <InspectorSlot host={inspectorHost} mobile={mobile} open={editable && (mobile ? sheetOpen : inspectorOpen)} onClose={() => setSheetOpen(false)}>
          {editable ? inspector : <p className="ws-hint">Nur Lesen – diese Handschrift lässt sich hier nicht bearbeiten.</p>}
        </InspectorSlot>
      </div>
    </div>
  );
}
