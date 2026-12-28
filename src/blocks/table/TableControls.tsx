import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { pixelScale } from '@/app/docZoom';
import { barSticky, setBarSticky } from '@/editor/BlockBar';
import { getBlockSelection } from '@/editor/blockUnits';
import { Icon } from '@/ui/Icon';
import type { Beside } from '@/blocks/collection/placeBeside';
import { isTouchInput } from '@/ui/lastPointer';
import { activeTable, editorBody, keepTableActive, measureTable, selectCells, tableAtDom, wrapperOf, type TableGeo } from './tableDom';
import { layoutColumns } from './tableExtensions';
import { LineMenu } from './TableMenu';
import { TABLE_UI } from './tableUi';
import {
  columnWidths,
  expandRect,
  lineRange,
  lineRect,
  MAX_COL_WIDTH,
  MAX_ROW_HEIGHT,
  MIN_COL_WIDTH,
  MIN_ROW_HEIGHT,
  moveLines,
  resizeWidths,
  selectRect,
  setColumnWidths,
  setRowHeight,
  snapCut,
  type Axis,
  type Rect,
  type TableRef,
} from './tableModel';
import { haptic } from '@/platform/haptic';

/** So weit neben der Tabelle bleiben die Griffe für die Maus sichtbar (px). */
const HOVER_MARGIN = 28;
/** So nah am rechten Rand wechselt der Zeilen-Griff nach rechts, erst so weit davon weg wieder nach links (px). */
const RIGHT_ZONE = { enter: 64, leave: 112 };
/** Dasselbe für den Spalten-Griff am unteren Rand. */
const BOTTOM_ZONE = { enter: 28, leave: 52 };
/** Ab so viel Weg ist es Ziehen statt Tippen. */
const DRAG_THRESHOLD = { mouse: 4, touch: 8 };
/** Am Rand der Tabelle bzw. des Fensters scrollt Ziehen weiter. */
const EDGE = 36;
/** Breite ziehen: erst so weit hinter dem rechten Rand wächst die Spalte von selbst weiter, höchstens so schnell (px je Frame). */
const GROW_AFTER = 48;
const GROW_MAX = 5;
/** Breite ziehen: so nah an der Textbreite rastet die Tabelle darauf ein (px). */
const SNAP = 10;

/** Was gezeichnet wird: Tabelle, Maße und die Zelle, um die es geht. */
interface Shown {
  table: TableRef;
  geo: TableGeo;
  /** Zelle unter der Maus bzw. an der Schreibmarke. */
  cell: Rect;
  /** Auswahl in dieser Tabelle (für die Anfasser beim Finger). */
  sel: Rect | null;
  /** Zeilen/Spalten, die die Griffe greifen. */
  rowLines: [number, number];
  colLines: [number, number];
  /** Maus am rechten Rand: Der Zeilen-Griff sitzt dann rechts. */
  rowRight: boolean;
  /** Maus am unteren Rand: Der Spalten-Griff sitzt dann unten. */
  colBottom: boolean;
}

type Preview =
  | { kind: 'move'; axis: Axis; from: number; to: number; at: number | null; delta: number }
  | { kind: 'width'; col: number; size: number; snapped: boolean }
  | { kind: 'height'; row: number; size: number }
  | { kind: 'range' };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Index der Zeile/Spalte an Stelle `v`. */
function lineAt(edges: number[], v: number): number {
  for (let i = 1; i < edges.length - 1; i++) if (v < edges[i]) return i - 1;
  return edges.length - 2;
}

function nearestEdge(edges: number[], v: number): number {
  return edges.reduce((best, e, i) => (Math.abs(e - v) < Math.abs(edges[best] - v) ? i : best), 0);
}

/** Zeigerposition im Editor-Körper – dieselben Maße wie `TableGeo`, Zoom herausgerechnet. */
function pointIn(body: HTMLElement, clientX: number, clientY: number) {
  const o = body.getBoundingClientRect();
  const k = pixelScale(body);
  return { x: (clientX - o.left) / k, y: (clientY - o.top) / k };
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/**
 * Griffe an der aktiven Tabelle, für Maus und Finger derselbe Code (Pointer-Events):
 *
 * - Griff über der Spalte bzw. neben der Zeile: Tippen öffnet das Menü, Ziehen verschiebt.
 * - Rechte Kante der Spalte: Breite. Alle Breiten werden dabei festgehalten (siehe `resizeWidths`): Die letzte
 *   Spalte ändert die Tabellenbreite, eine Linie dazwischen hält die Tabelle möglichst auf der Seite.
 * - Untere Kante der Zeile: Mindesthöhe (nur Maus; mit dem Finger über das Zeilen-Menü).
 * - Finger: zwei Punkte an den Ecken der Auswahl ziehen sie über mehrere Zellen auf.
 *
 * Gezeichnet wird neben der Tabelle im Editor-Körper, weil ihr Rahmen alles abschneidet, was übersteht.
 */
export function TableControls({ editor }: { editor: Editor }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [touch, setTouch] = useState(isTouchInput);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [menu, setMenu] = useState<{ axis: Axis; anchor: HTMLElement; beside?: Beside } | null>(null);
  const hoverCell = useRef<HTMLElement | null>(null);
  const nearRight = useRef(false);
  const nearBottom = useRef(false);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  /** Während des Ziehens bleibt die gegriffene Zelle, egal was unter dem Zeiger liegt. */
  const dragging = useRef(false);
  const menuOpen = useRef(false);
  menuOpen.current = !!menu;
  const abort = useRef<(() => void) | null>(null);

  const measure = useCallback(() => {
    if (editor.isDestroyed) return;
    const { view, state } = editor;
    const active = editor.isEditable ? activeTable(editor) : null;
    let table: TableRef | null = null;
    let cell: Rect | null = null;

    const td = hoverCell.current;
    if (editor.isEditable && td && view.dom.contains(td) && !menuOpen.current) {
      const wrapper = td.closest<HTMLElement>('.tableWrapper');
      table = wrapper && tableAtDom(view, wrapper);
      const pos = table ? view.posAtDOM(td, 0) - 1 - table.start : -1;
      if (table && table.map.map.includes(pos)) cell = table.map.findCell(pos);
    }
    if (!cell && active) {
      table = active.table;
      cell = active.rect;
    }
    const geo = table && measureTable(view, table);
    if (!table || !cell || !geo) return setShown(null);

    const sel = active?.table.pos === table.pos && !getBlockSelection(state).length ? expandRect(table.map, active.rect) : null;
    const { width, height } = table.map;
    // Sind ganze Spalten/Zeilen markiert und die Zelle liegt darin, greift der Griff alle zusammen.
    const inCols = sel && sel.top === 0 && sel.bottom === height && sel.left <= cell.left && cell.right <= sel.right;
    const inRows = sel && sel.left === 0 && sel.right === width && sel.top <= cell.top && cell.bottom <= sel.bottom;
    const next: Shown = {
      table,
      geo,
      cell,
      sel,
      rowRight: nearRight.current && !isTouchInput(),
      colBottom: nearBottom.current && !isTouchInput(),
      colLines: inCols && !(inRows && width > 1) ? [sel.left, sel.right] : lineRange(table.map, 'col', cell.left, inRows ? cell.left + 1 : cell.right),
      rowLines: inRows && !(inCols && height > 1) ? [sel.top, sel.bottom] : lineRange(table.map, 'row', cell.top, inCols ? cell.top + 1 : cell.bottom),
    };
    setShown((cur) => (cur && cur.table.node === next.table.node && same({ ...cur, table: cur.table.pos }, { ...next, table: next.table.pos }) ? cur : next));
  }, [editor]);

  // Neu messen, wenn sich Text, Auswahl, Fokus, Größe oder Scrollstand ändern – gebündelt pro Frame.
  useEffect(() => {
    let raf = 0;
    const schedule = () => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          measure();
        });
    };
    const body = editorBody(editor.view);
    const observer = new ResizeObserver(schedule);
    observer.observe(editor.view.dom);

    /** Zelle unter der Maus; knapp neben der Tabelle bleibt die letzte, damit der Weg zum Griff frei ist. */
    function onMove(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || e.buttons || dragging.current) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest('.c-table-ui')) return;
      // Die Griffe wechseln die Seite, je nachdem, an welchem Rand die Maus ist.
      const over = (t && editor.view.dom.contains(t) ? t.closest('.tableWrapper') : null) ?? hoverCell.current?.closest('.tableWrapper');
      const table = over?.querySelector('table');
      if (over && table && !menuOpen.current) {
        const r = table.getBoundingClientRect();
        const near = (gap: number, zone: typeof RIGHT_ZONE, was: boolean) => gap < (was ? zone.leave : zone.enter);
        const right = near(Math.min(r.right, over.getBoundingClientRect().right) - e.clientX, RIGHT_ZONE, nearRight.current);
        const bottom = near(r.bottom - e.clientY, BOTTOM_ZONE, nearBottom.current);
        if (right !== nearRight.current || bottom !== nearBottom.current) {
          nearRight.current = right;
          nearBottom.current = bottom;
          schedule();
        }
      }
      let cell = t && editor.view.dom.contains(t) ? t.closest<HTMLElement>('td,th') : null;
      if (cell && !cell.closest('.tableWrapper')) cell = null;
      if (!cell && hoverCell.current?.isConnected) {
        const r = hoverCell.current.closest('.tableWrapper')!.getBoundingClientRect();
        if (e.clientX > r.left - HOVER_MARGIN && e.clientX < r.right + HOVER_MARGIN && e.clientY > r.top - HOVER_MARGIN && e.clientY < r.bottom + HOVER_MARGIN) return;
      }
      if (cell === hoverCell.current) return;
      hoverCell.current = cell;
      schedule();
    }
    let pressed: { x: number; y: number } | null = null;
    /** Außerhalb geklickt: Tabelle nicht mehr aktiv. (Im Notiz-Editor macht das BlockSelection, geteilte Seiten haben keine.) */
    function release(target: EventTarget | null) {
      const t = target instanceof Element ? target : null;
      const sticky = barSticky(editor);
      if (sticky === null || editor.state.doc.nodeAt(sticky)?.type.name !== 'table' || t?.closest(`${TABLE_UI},.tableWrapper,.c-block-bar,.b-pop,.note-panel,.c-editor-toolbar`)) return;
      setBarSticky(editor, null);
      // Markierte Zellen blieben sonst eingefärbt stehen: Ohne Fokus verschiebt der Tipp die Auswahl nicht. Kein `focus()`, das öffnete die Tastatur.
      const { selection, doc, tr } = editor.state;
      if (selection instanceof CellSelection && !editor.view.hasFocus()) editor.view.dispatch(tr.setSelection(Selection.near(doc.resolve(selection.$anchorCell.pos + 1))));
    }
    function onUp(e: PointerEvent) {
      if (pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 10) release(e.target);
      pressed = null;
      schedule();
    }
    /** Der Browser hat die Geste zum Scrollen übernommen. */
    function onCancel() {
      pressed = null;
    }
    function onDown(e: PointerEvent) {
      const isTouch = e.pointerType !== 'mouse';
      setTouch(isTouch);
      if (isTouch) hoverCell.current = null;
      // Mit dem Finger ist das Aufsetzen oft nur der Anfang vom Scrollen – dann zählt erst das Loslassen an derselben Stelle.
      pressed = isTouch ? { x: e.clientX, y: e.clientY } : null;
      if (!isTouch) release(e.target);
      schedule();
    }

    /** Kanten und Griffe liegen neben der Tabelle, nicht in ihr: Seitliches Scrollen darüber an sie weiterreichen. */
    function onWheel(e: WheelEvent) {
      const s = shownRef.current;
      if (!s || e.ctrlKey || !(e.target instanceof Element) || !e.target.closest('.c-table-ui')) return;
      const by = (e.shiftKey && !e.deltaX ? e.deltaY : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0) * (e.deltaMode === 1 ? 16 : 1);
      const wrapper = by && wrapperOf(editor.view, s.table.pos);
      if (!wrapper || wrapper.scrollWidth <= wrapper.clientWidth) return;
      // Sonst deutet der Browser die Geste als „zurück“.
      e.preventDefault();
      wrapper.scrollLeft += by;
    }

    editor.on('transaction', schedule);
    body?.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    window.addEventListener('resize', schedule);
    // Nur Scrollen im Editor-Körper (breite Tabellen) verschiebt etwas; die Seite nimmt die Griffe selbst mit.
    body?.addEventListener('scroll', schedule, true);
    // Aufgeklappte breite Tabellen (tableReveal.ts) verschieben ihre Kanten erst am Ende der Bewegung endgültig.
    body?.addEventListener('transitionend', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      abort.current?.();
      editor.off('transaction', schedule);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      window.removeEventListener('resize', schedule);
      body?.removeEventListener('scroll', schedule, true);
      body?.removeEventListener('transitionend', schedule);
      body?.removeEventListener('wheel', onWheel);
    };
  }, [editor, measure]);

  /**
   * Eine Zieh-Geste vom Drücken bis zum Loslassen. `move` bekommt die Zeigerposition im Editor-Körper und frische
   * Maße, `drop` läuft beim Loslassen, `cleanup` immer (auch bei Esc und Abbruch durch das System).
   */
  function drag(
    e: ReactPointerEvent<HTMLElement>,
    opts: {
      scroll: 'x' | 'y' | 'both' | 'none';
      /** Läuft in jedem Frame des Ziehens; `true`, wenn sich dadurch etwas geändert hat. */
      tick?: (clientX: number) => boolean;
      begin?: () => void;
      move: (p: { x: number; y: number }, geo: TableGeo, table: TableRef) => void;
      drop: (table: TableRef) => void;
      cleanup?: () => void;
      tap?: () => void;
    },
  ) {
    const s = shownRef.current;
    const wrapper = s && wrapperOf(editor.view, s.table.pos);
    const body = editorBody(editor.view);
    if (e.button !== 0 || !s || !wrapper || !body || dragging.current) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const id = e.pointerId;
    handle.setPointerCapture(id);
    const start = { x: e.clientX, y: e.clientY };
    let last = start;
    const threshold = e.pointerType === 'mouse' ? DRAG_THRESHOLD.mouse : DRAG_THRESHOLD.touch;
    const { width, height } = s.table.map;
    const page = scrollParent(wrapper);
    let active = false;
    let raf = 0;

    /** Tabelle, wie sie jetzt ist – `null`, wenn sie währenddessen (z. B. per Sync) umgebaut wurde. */
    const live = () => {
      const t = tableAtDom(editor.view, wrapper);
      return t && t.map.width === width && t.map.height === height ? t : null;
    };
    const update = () => {
      const table = live();
      const geo = table && measureTable(editor.view, table);
      if (!table || !geo) return finish(false);
      opts.move(pointIn(body, last.x, last.y), geo, table);
      measure();
    };
    const autoScroll = () => {
      raf = requestAnimationFrame(autoScroll);
      let moved = false;
      const push = (el: HTMLElement, axis: 'scrollLeft' | 'scrollTop', v: number, min: number, max: number) => {
        const by = v < min + EDGE ? -Math.min(12, (min + EDGE - v) / 3) : v > max - EDGE ? Math.min(12, (v - max + EDGE) / 3) : 0;
        const before = el[axis];
        if (by) el[axis] += by;
        if (el[axis] !== before) moved = true;
      };
      if (opts.tick?.(last.x)) moved = true;
      if (opts.scroll === 'x' || opts.scroll === 'both') {
        const r = wrapper.getBoundingClientRect();
        push(wrapper, 'scrollLeft', last.x, Math.max(0, r.left), Math.min(window.innerWidth, r.right));
      }
      if ((opts.scroll === 'y' || opts.scroll === 'both') && page) {
        const r = page.getBoundingClientRect();
        push(page, 'scrollTop', last.y, Math.max(0, r.top), Math.min(window.innerHeight, r.bottom));
      }
      if (moved) update();
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      last = { x: ev.clientX, y: ev.clientY };
      if (!active) {
        if (Math.hypot(last.x - start.x, last.y - start.y) < threshold) return;
        active = true;
        document.body.classList.add('is-table-dragging');
        opts.begin?.();
        raf = requestAnimationFrame(autoScroll);
      }
      update();
    };
    const finish = (commit: boolean) => {
      if (!dragging.current) return;
      dragging.current = false;
      abort.current = null;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      document.body.classList.remove('is-table-dragging');
      setPreview(null);
      const table = commit && active ? live() : null;
      if (table) opts.drop(table);
      opts.cleanup?.();
      if (commit && !active) opts.tap?.();
      if (!editor.isDestroyed) measure();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      // Bei schnellen Gesten liegt zwischen letzter Bewegung und Loslassen noch ein Stück Weg.
      onMove(ev);
      finish(true);
    };
    const onCancel = (ev: PointerEvent) => ev.pointerId === id && finish(false);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    dragging.current = true;
    abort.current = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  }

  /** Nach dem Loslassen sind Zellen markiert – dafür braucht es keine Tastatur. */
  const closeKeyboard = () => {
    if (isTouchInput() && !editor.isDestroyed) (editor.view.dom as HTMLElement).blur();
  };

  /** Menü am Griff: nah am Zeiger, aber möglichst neben dem sichtbaren Teil der Tabelle. */
  function besideTable(tablePos: number, x: number, y: number): Beside | undefined {
    const wrapper = wrapperOf(editor.view, tablePos);
    const table = wrapper?.querySelector('table')?.getBoundingClientRect();
    if (!wrapper || !table) return;
    const view = wrapper.getBoundingClientRect();
    return { x, y, avoid: { left: Math.max(table.left, view.left), top: table.top, right: Math.min(table.right, view.right), bottom: table.bottom } };
  }

  function startMove(e: ReactPointerEvent<HTMLElement>, axis: Axis) {
    const s = shownRef.current;
    if (!s) return;
    const anchor = e.currentTarget;
    const point = { x: e.clientX, y: e.clientY };
    const [from, to] = axis === 'row' ? s.rowLines : s.colLines;
    const edgesOf = (geo: TableGeo) => (axis === 'row' ? geo.rows : geo.cols);
    const mark = (dragging: boolean) => selectCells(editor, s.table.pos, lineRect(s.table.map, axis, from, to), dragging);
    let grab: number | null = null;
    let at: number | null = null;
    drag(e, {
      scroll: axis === 'row' ? 'y' : 'x',
      begin: () => mark(true),
      move: (p, geo, table) => {
        const v = axis === 'row' ? p.y : p.x;
        const edges = edgesOf(geo);
        grab ??= v - edges[from];
        const cut = snapCut(table.map, axis, nearestEdge(edges, v));
        const next = cut >= from && cut <= to ? null : cut;
        if (next !== at) haptic();
        at = next;
        setPreview({ kind: 'move', axis, from, to, at, delta: v - grab - edges[from] });
      },
      drop: (table) => {
        if (at === null) return;
        const { tr } = editor.state;
        const range = moveLines(tr, table.pos, axis, from, to, at);
        if (range) editor.view.dispatch(selectRect(tr, table.pos, lineRect(table.map, axis, ...range)));
        keepTableActive(editor, table.pos);
      },
      cleanup: closeKeyboard,
      tap: () => {
        mark(false);
        setMenu({ axis, anchor, beside: besideTable(s.table.pos, point.x, point.y) });
      },
    });
  }

  /** Rechtsklick auf den Griff: dasselbe Menü wie beim Klick, statt dem des Browsers. */
  function openMenu(e: ReactMouseEvent<HTMLElement>, axis: Axis) {
    e.preventDefault();
    const s = shownRef.current;
    if (!s || dragging.current) return;
    const [from, to] = axis === 'row' ? s.rowLines : s.colLines;
    selectCells(editor, s.table.pos, lineRect(s.table.map, axis, from, to));
    setMenu({ axis, anchor: e.currentTarget, beside: besideTable(s.table.pos, e.clientX, e.clientY) });
  }

  function startWidth(e: ReactPointerEvent<HTMLElement>, col: number) {
    const s = shownRef.current;
    const wrapper = s && wrapperOf(editor.view, s.table.pos);
    const tableEl = wrapper?.querySelector('table');
    const body = editorBody(editor.view);
    if (!s || !wrapper || !tableEl || !body) return;
    const before = s.geo.cols.slice(1).map((c, i) => Math.round(c - s.geo.cols[i]));
    let widths = before;
    // Die Breite folgt nur dem Weg des Zeigers. Aus der Spaltenposition gerechnet liefe sie davon, sobald die
    // Tabelle dabei scrollt: Am rechten Ende verschiebt jede Änderung die Position gleich noch einmal.
    const startX = pointIn(body, e.clientX, e.clientY).x;
    let extra = 0;
    // Summe der Spalten, bei der die Tabelle samt Rahmen genau so breit ist wie der Text.
    const total = before.reduce((sum, w) => sum + w, 0);
    const page = total + wrapper.clientWidth - tableEl.offsetWidth;
    // Breite der gezogenen Spalte, bei der die Tabelle auf Textbreite kommt. Eine Linie mitten in einer
    // Tabelle, die die Seite schon füllt, hält sie dort – da gibt es nichts einzurasten.
    const fill = before[col] + page - total;
    const canSnap = col === before.length - 1 || total < page - 1;
    let snapped = false;
    const downX = e.clientX;
    drag(e, {
      scroll: 'none',
      tick: (clientX) => {
        // Nie links vom Startpunkt: Am schmalen Fenster liegt die Kante schon in der Randzone, sonst wüchse sie beim Verkleinern.
        const limit = Math.max(downX + 12, Math.min(window.innerWidth - GROW_AFTER, wrapper.getBoundingClientRect().right + GROW_AFTER));
        const over = clientX - limit;
        if (over <= 0 || widths[col] >= MAX_COL_WIDTH) return false;
        extra += Math.min(GROW_MAX, 1 + over / 24);
        return true;
      },
      move: (p) => {
        let size = Math.round(clamp(before[col] + p.x - startX + extra, MIN_COL_WIDTH, MAX_COL_WIDTH));
        const snap = canSnap && fill >= MIN_COL_WIDTH && fill <= MAX_COL_WIDTH && Math.abs(size - fill) <= SNAP;
        if (snap) size = fill;
        // Kurzes Ticken beim Einrasten – nur wo das Gerät es kann (Android; Apple-Geräte nicht).
        if (snap && !snapped) haptic();
        snapped = snap;
        widths = resizeWidths(before, col, size, page);
        layoutColumns(tableEl, widths);
        // Die gezogene Kante bleibt im sichtbaren Ausschnitt.
        const now = shownRef.current && measureTable(editor.view, shownRef.current.table);
        if (now && now.cols[col + 1] > now.viewRight) wrapper.scrollLeft += now.cols[col + 1] - now.viewRight;
        setPreview({ kind: 'width', col, size, snapped });
      },
      drop: (table) => {
        editor.view.dispatch(setColumnWidths(editor.state.tr, table.pos, widths));
      },
      // Ob übernommen oder abgebrochen: danach gilt, was im Dokument steht.
      cleanup: () => {
        const table = !editor.isDestroyed && tableAtDom(editor.view, wrapper);
        if (table) layoutColumns(tableEl, columnWidths(table.node, table.map));
      },
    });
  }

  function startHeight(e: ReactPointerEvent<HTMLElement>, row: number) {
    const s = shownRef.current;
    const body = editorBody(editor.view);
    if (!s || !body) return;
    let size = 0;
    const grab = pointIn(body, e.clientX, e.clientY).y - s.geo.rows[row + 1];
    drag(e, {
      scroll: 'y',
      move: (p, geo) => {
        size = Math.round(clamp(p.y - grab - geo.rows[row], MIN_ROW_HEIGHT, MAX_ROW_HEIGHT));
        setPreview({ kind: 'height', row, size });
      },
      drop: (table) => editor.view.dispatch(setRowHeight(editor.state.tr, table.pos, row, size)),
    });
  }

  /** Auswahl an einer Ecke aufziehen; die gegenüberliegende bleibt stehen. */
  function startRange(e: ReactPointerEvent<HTMLElement>, corner: 'start' | 'end') {
    const sel = shownRef.current?.sel;
    if (!sel) return;
    const fixed = corner === 'end' ? { row: sel.top, col: sel.left } : { row: sel.bottom - 1, col: sel.right - 1 };
    let current: Rect = sel;
    drag(e, {
      scroll: 'both',
      begin: () => setPreview({ kind: 'range' }),
      move: (p, geo, table) => {
        // Der Anfasser sitzt genau auf der Ecke: etwas nach innen messen, sonst nimmt schon ein Zittern die Nachbarn mit.
        const inset = corner === 'end' ? -12 : 12;
        const row = lineAt(geo.rows, p.y + inset);
        const col = lineAt(geo.cols, p.x + inset);
        const next = expandRect(table.map, {
          left: Math.min(col, fixed.col),
          right: Math.max(col, fixed.col) + 1,
          top: Math.min(row, fixed.row),
          bottom: Math.max(row, fixed.row) + 1,
        });
        if (same(next, current)) return;
        current = next;
        haptic();
        selectCells(editor, table.pos, next, true);
      },
      drop: (table) => keepTableActive(editor, table.pos),
      cleanup: closeKeyboard,
      tap: () => shownRef.current && selectCells(editor, shownRef.current.table.pos, sel),
    });
  }

  if (!shown) return null;
  const { geo, cell, sel, colLines, rowLines, rowRight, colBottom } = shown;
  const { cols, rows, viewLeft, viewRight } = geo;
  const top = rows[0];
  const bottom = rows[rows.length - 1];
  const inView = (x: number) => x >= viewLeft - 1 && x <= viewRight + 1;
  const left = Math.max(cols[0], viewLeft);
  const right = Math.min(cols[cols.length - 1], viewRight);
  // Griff über dem sichtbaren Teil der Spalte.
  const colFrom = Math.max(cols[colLines[0]], viewLeft);
  const colTo = Math.min(cols[colLines[1]], viewRight);
  const moving = preview?.kind === 'move' ? preview : null;
  const showGrips = !preview || moving;
  const wide = (from: number, to: number): CSSProperties => ({ left: from, width: to - from });
  /** Kanten der Zelle, an denen sich die Breite ziehen lässt. */
  const widthEdges = touch ? [cell.right] : [cell.left, cell.right].filter((i) => i > 0);

  return (
    <div className={`c-table-ui${touch ? ' is-touch' : ''}`} contentEditable={false}>
      {showGrips && colTo - colFrom > 12 && (
        <button
          type="button"
          tabIndex={-1}
          className={`c-table-grip is-col${colBottom ? ' is-bottom' : ''}${moving?.axis === 'col' || menu?.axis === 'col' ? ' is-active' : ''}`}
          style={{ top: colBottom ? geo.viewBottom : top, ...wide(colFrom, colTo) }}
          aria-label="Spalte: tippen für Menü, ziehen zum Verschieben"
          title="Klicken für Menü, ziehen zum Verschieben"
          onPointerDown={(e) => startMove(e, 'col')}
          onContextMenu={(e) => openMenu(e, 'col')}
        >
          <span>
            <Icon name="grip" />
          </span>
        </button>
      )}
      {showGrips && (
        <button
          type="button"
          tabIndex={-1}
          className={`c-table-grip is-row${rowRight ? ' is-right' : ''}${moving?.axis === 'row' || menu?.axis === 'row' ? ' is-active' : ''}`}
          style={{ left: rowRight ? right : left, top: rows[rowLines[0]], height: rows[rowLines[1]] - rows[rowLines[0]] }}
          aria-label="Zeile: tippen für Menü, ziehen zum Verschieben"
          title="Klicken für Menü, ziehen zum Verschieben"
          onPointerDown={(e) => startMove(e, 'row')}
          onContextMenu={(e) => openMenu(e, 'row')}
        >
          <span>
            <Icon name="grip" />
          </span>
        </button>
      )}

      {!moving &&
        preview?.kind !== 'range' &&
        widthEdges.map(
          (i) =>
            inView(cols[i]) && (
              <div
                key={`w${i}`}
                className="c-table-edge is-col"
                style={touch ? { left: cols[i], top } : { left: cols[i], top: rows[cell.top], height: rows[cell.bottom] - rows[cell.top] }}
                role="separator"
                aria-orientation="vertical"
                aria-label="Spaltenbreite ziehen"
                onPointerDown={(e) => startWidth(e, i - 1)}
              >
                {touch && <span />}
              </div>
            ),
        )}
      {!moving && !touch && (
        <div
          className="c-table-edge is-row"
          style={{ top: rows[cell.bottom], ...wide(Math.max(cols[cell.left], left), Math.min(cols[cell.right], right)) }}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Zeilenhöhe ziehen"
          onPointerDown={(e) => startHeight(e, cell.bottom - 1)}
        />
      )}

      {touch && sel && !moving && preview?.kind !== 'width' && !menu && (
        <>
          {(sel.right - sel.left > 1 || sel.bottom - sel.top > 1) && inView(cols[sel.left]) && (
            <div className="c-table-dot" style={{ left: cols[sel.left], top: rows[sel.top] }} aria-label="Auswahl oben links aufziehen" onPointerDown={(e) => startRange(e, 'start')} />
          )}
          {inView(cols[sel.right]) && (
            <div className="c-table-dot" style={{ left: cols[sel.right], top: rows[sel.bottom] }} aria-label="Auswahl unten rechts aufziehen" onPointerDown={(e) => startRange(e, 'end')} />
          )}
        </>
      )}

      {preview?.kind === 'width' && (
        <div className={`c-table-guide is-col${preview.snapped ? ' is-snapped' : ''}`} style={{ left: cols[preview.col + 1], top, height: bottom - top }}>
          <span>{preview.snapped ? 'Seitenbreite' : preview.size}</span>
        </div>
      )}
      {preview?.kind === 'height' && (
        <div className="c-table-guide is-row" style={{ top: rows[preview.row] + preview.size, ...wide(left, right) }}>
          <span>{preview.size}</span>
        </div>
      )}
      {moving && (
        <>
          <div
            className="c-table-ghost"
            style={
              moving.axis === 'col'
                ? { left: cols[moving.from] + moving.delta, width: cols[moving.to] - cols[moving.from], top, height: bottom - top }
                : { top: rows[moving.from] + moving.delta, height: rows[moving.to] - rows[moving.from], left, width: right - left }
            }
          />
          {moving.at !== null && (
            <div
              className={`c-table-guide is-${moving.axis}`}
              style={moving.axis === 'col' ? { left: cols[moving.at], top, height: bottom - top } : { top: rows[moving.at], ...wide(left, right) }}
            />
          )}
        </>
      )}

      {menu && <LineMenu editor={editor} axis={menu.axis} anchor={menu.anchor} beside={menu.beside} onClose={() => setMenu(null)} />}
    </div>
  );
}
