import type { Editor } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { pixelScale } from '@/app/docZoom';
import { barSticky, setBarSticky } from '@/editor/BlockBar';
import { getBlockSelection } from '@/editor/blockUnits';
import { isTouchInput } from '@/ui/lastPointer';
import { lineRange, selectedTable, selectRect, lineRect, tableRef, type Axis, type Rect, type TableRef } from './tableModel';

/** Maße der gezeichneten Tabelle in CSS-Pixeln des Editor-Körpers (Dokument-Zoom herausgerechnet). */
export interface TableGeo {
  /** Kanten der Spalten bzw. Zeilen, jeweils eine mehr als es Spalten/Zeilen gibt. */
  cols: number[];
  rows: number[];
  /** Sichtbarer Ausschnitt: Breite Tabellen scrollen in ihrem Rahmen. */
  viewLeft: number;
  viewRight: number;
  /** Unterkante des Rahmens – unter einer breiten Tabelle liegt noch ihr Scrollbalken. */
  viewBottom: number;
}

export function wrapperOf(view: EditorView, tablePos: number): HTMLElement | null {
  const dom = view.nodeDOM(tablePos);
  return dom instanceof HTMLElement && dom.classList.contains('tableWrapper') ? dom : null;
}

export const editorBody = (view: EditorView) => (view.dom as HTMLElement).closest<HTMLElement>('.c-editor-body');

/** Lücken (nur verbundene Zellen an dieser Kante) gleichmäßig zwischen den Nachbarn aufteilen. */
function fill(edges: (number | undefined)[]): number[] {
  const out = edges.slice();
  for (let i = 1; i < out.length; i++) {
    if (out[i] !== undefined) continue;
    let j = i;
    while (j < out.length - 1 && out[j] === undefined) j++;
    const a = out[i - 1] ?? 0;
    const b = out[j] ?? a;
    out[i] = a + (b - a) / (j - i + 1);
  }
  return out.map((e) => e ?? 0);
}

export function measureTable(view: EditorView, table: TableRef): TableGeo | null {
  const wrapper = wrapperOf(view, table.pos);
  const body = editorBody(view);
  if (!wrapper || !body) return null;
  const k = pixelScale(body);
  const origin = body.getBoundingClientRect();
  const x = (v: number) => (v - origin.left) / k;
  const y = (v: number) => (v - origin.top) / k;
  const cols = new Array<number | undefined>(table.map.width + 1).fill(undefined);
  for (const pos of new Set(table.map.map)) {
    const dom = view.nodeDOM(table.start + pos);
    if (!(dom instanceof HTMLElement)) continue;
    const { left, right } = table.map.findCell(pos);
    const r = dom.getBoundingClientRect();
    cols[left] ??= x(r.left);
    cols[right] ??= x(r.right);
  }
  const rows: (number | undefined)[] = [];
  table.node.forEach((_row, offset, i) => {
    const dom = view.nodeDOM(table.start + offset);
    if (!(dom instanceof HTMLElement)) return;
    const r = dom.getBoundingClientRect();
    rows[i] = y(r.top);
    rows[i + 1] = y(r.bottom);
  });
  if (rows.length !== table.map.height + 1) return null;
  const w = wrapper.getBoundingClientRect();
  return { cols: fill(cols), rows: fill(rows), viewLeft: x(w.left), viewRight: x(w.right), viewBottom: y(w.bottom) };
}

/** Gezeichnete Breite jeder Spalte. */
export function measuredWidths(view: EditorView, table: TableRef): number[] | null {
  const geo = measureTable(view, table);
  return geo && geo.cols.slice(1).map((c, i) => Math.round(c - geo.cols[i]));
}

/** Tabelle, mit der gerade gearbeitet wird: Schreibmarke darin, oder zuletzt darin getippt (auch ohne Fokus). */
export function activeTable(editor: Editor): { table: TableRef; rect: Rect } | null {
  if (getBlockSelection(editor.state).length) return null;
  const sel = selectedTable(editor.state);
  if (!sel) return null;
  if (editor.view.hasFocus()) return sel;
  const sticky = barSticky(editor);
  return sticky !== null && sticky <= sel.table.pos && sel.table.pos < sticky + (editor.state.doc.nodeAt(sticky)?.nodeSize ?? 0) ? sel : null;
}

/**
 * Nach einem Befehl weiterarbeiten: Die Tabelle bleibt aktiv (Griffe, Optionsleiste). Mit der Maus geht der Fokus zurück
 * in den Text; mit dem Finger nicht, sonst klappt die Bildschirmtastatur auf und verdeckt, was man gerade ändert.
 */
export function keepTableActive(editor: Editor, tablePos: number) {
  setBarSticky(editor, tablePos);
  if (!isTouchInput()) editor.view.focus();
}

/**
 * Zellen auswählen. Mit dem Finger geht die Tastatur dabei zu: Eine Zell-Auswahl braucht keine, der Platz schon.
 * Während einer Zieh-Geste (`dragging`) bleibt sie offen – beim Schließen rutscht die Seite unter dem Finger weg.
 */
export function selectCells(editor: Editor, tablePos: number, rect: Rect, dragging = false) {
  setBarSticky(editor, tablePos);
  editor.view.dispatch(selectRect(editor.state.tr, tablePos, rect));
  if (isTouchInput()) {
    if (!dragging) (editor.view.dom as HTMLElement).blur();
  } else if (!editor.view.hasFocus()) editor.view.focus();
}

/** Ganze Zeilen bzw. Spalten der aktuellen Auswahl markieren. */
export function selectLines(editor: Editor, axis: Axis) {
  const sel = selectedTable(editor.state);
  if (!sel) return;
  const { table, rect } = sel;
  const [from, to] = axis === 'row' ? lineRange(table.map, axis, rect.top, rect.bottom) : lineRange(table.map, axis, rect.left, rect.right);
  selectCells(editor, table.pos, lineRect(table.map, axis, from, to));
}

/** Position der Tabelle zu ihrem Rahmen im DOM – auch wenn sich das Dokument inzwischen verschoben hat. */
export function tableAtDom(view: EditorView, wrapper: HTMLElement): TableRef | null {
  const tbody = wrapper.querySelector('tbody');
  if (!wrapper.isConnected || !tbody) return null;
  return tableRef(view.state.doc, view.posAtDOM(tbody, 0) - 1);
}
