import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import {
  addColumn,
  addRow,
  CellSelection,
  columnIsHeader,
  findTable,
  isInTable,
  mergeCells,
  rowIsHeader,
  selectedRect,
  splitCell,
  TableMap,
  tableNodeTypes,
  type Rect,
} from '@tiptap/pm/tables';

/**
 * Rechenteil der Tabelle: Zeilen und Spalten verschieben, verdoppeln, einfügen, Breiten setzen.
 * Alles arbeitet auf einer Transaktion und ohne DOM. Zwei Regeln gelten überall:
 *
 * - Verbundene Zellen werden nie zerschnitten: Bereiche wachsen auf ganze Zellen, Ziele rasten an der
 *   nächsten Kante ein, die durch keine verbundene Zelle läuft.
 * - Die Kopfzeile ist die erste Zeile, die Kopfspalte die erste Spalte – auch nach dem Verschieben.
 */

export type Axis = 'row' | 'col';
export type { Rect };

/** Schmaler lässt sich eine Spalte nicht ziehen (px). */
export const MIN_COL_WIDTH = 48;
/** Mindestbreite von Spalten ohne eigene Breite (px). */
export const AUTO_COL_WIDTH = 80;
export const MAX_COL_WIDTH = 1200;
export const MIN_ROW_HEIGHT = 32;
export const MAX_ROW_HEIGHT = 1000;

export interface TableRef {
  pos: number;
  /** Position direkt in der Tabelle – darauf beziehen sich die Zellpositionen der Map. */
  start: number;
  node: PMNode;
  map: TableMap;
}

export function tableRef(doc: PMNode, pos: number): TableRef | null {
  const node = pos >= 0 && pos < doc.content.size ? doc.nodeAt(pos) : null;
  return node?.type.spec.tableRole === 'table' ? { pos, start: pos + 1, node, map: TableMap.get(node) } : null;
}

/** Tabelle, in der die Auswahl steht, samt ausgewähltem Bereich (ganze Zellen). */
export function selectedTable(state: EditorState): { table: TableRef; rect: Rect } | null {
  if (!isInTable(state)) return null;
  const found = findTable(state.selection.$from);
  const table = found && tableRef(state.doc, found.pos);
  if (!table) return null;
  const { left, right, top, bottom } = selectedRect(state);
  return { table, rect: { left, right, top, bottom } };
}

// ---------- Bereiche ----------

/** Bereich so weit vergrößern, dass er nur ganze Zellen enthält. */
export function expandRect(map: TableMap, rect: Rect): Rect {
  const r = { ...rect };
  for (let grown = true; grown; ) {
    grown = false;
    for (const pos of map.cellsInRect(r)) {
      const c = map.findCell(pos);
      if (c.left < r.left || c.right > r.right || c.top < r.top || c.bottom > r.bottom) {
        r.left = Math.min(r.left, c.left);
        r.right = Math.max(r.right, c.right);
        r.top = Math.min(r.top, c.top);
        r.bottom = Math.max(r.bottom, c.bottom);
        grown = true;
      }
    }
  }
  return r;
}

export const lineCount = (map: TableMap, axis: Axis) => (axis === 'row' ? map.height : map.width);
export const lineRect = (map: TableMap, axis: Axis, from: number, to: number): Rect =>
  axis === 'row' ? { left: 0, right: map.width, top: from, bottom: to } : { left: from, right: to, top: 0, bottom: map.height };

/** Läuft die Kante vor Zeile/Spalte `i` durch keine verbundene Zelle? */
function isCut(map: TableMap, axis: Axis, i: number): boolean {
  if (i <= 0 || i >= lineCount(map, axis)) return true;
  const { width, height, map: cells } = map;
  if (axis === 'row') {
    for (let c = 0; c < width; c++) if (cells[i * width + c] === cells[(i - 1) * width + c]) return false;
  } else {
    for (let r = 0; r < height; r++) if (cells[r * width + i] === cells[r * width + i - 1]) return false;
  }
  return true;
}

/** Zeilen/Spalten `from` bis `to` (ohne `to`), erweitert um alles, was über verbundene Zellen daran hängt. */
export function lineRange(map: TableMap, axis: Axis, from: number, to: number): [number, number] {
  while (!isCut(map, axis, from)) from--;
  while (!isCut(map, axis, to)) to++;
  return [from, to];
}

/** Nächste Kante zu `i`, an der sich etwas einfügen lässt, ohne eine verbundene Zelle zu zerschneiden. */
export function snapCut(map: TableMap, axis: Axis, i: number): number {
  for (let d = 0; ; d++) {
    if (i - d >= 0 && isCut(map, axis, i - d)) return i - d;
    if (i + d <= lineCount(map, axis) && isCut(map, axis, i + d)) return i + d;
  }
}

export function cellSelection(doc: PMNode, table: TableRef, rect: Rect): CellSelection {
  const { map, start } = table;
  const r = expandRect(map, rect);
  return CellSelection.create(doc, start + map.map[r.top * map.width + r.left], start + map.map[(r.bottom - 1) * map.width + r.right - 1]);
}

/** Bereich als Zell-Auswahl setzen. */
export function selectRect(tr: Transaction, tablePos: number, rect: Rect): Transaction {
  const table = tableRef(tr.doc, tablePos);
  return table ? tr.setSelection(cellSelection(tr.doc, table, rect)) : tr;
}

// ---------- Kopfzeile / Kopfspalte ----------

interface Headers {
  row: boolean;
  col: boolean;
}

function currentHeaders(node: PMNode, map: TableMap): Headers {
  // Eine Kopfzelle über die ganze Höhe gehört zur Kopfzeile – für eine Kopfspalte muss darunter noch eine beginnen.
  const startsBelow = map.map.some((pos, i) => i % map.width === 0 && map.findCell(pos).top > 0);
  const row = rowIsHeader(map, node, 0);
  // Bei nur einer Zeile beginnt darunter nichts: Dort zählt die erste Zelle, sofern sie nicht zur Kopfzeile gehört.
  return { row, col: (startsBelow || (map.height === 1 && !row)) && columnIsHeader(map, node, 0) };
}

/** Kopfzeile bzw. Kopfspalte an? */
export const hasHeader = (table: TableRef, axis: Axis) => currentHeaders(table.node, table.map)[axis];

/** Kopfzeile bzw. Kopfspalte an- oder ausschalten. */
export function toggleHeader(tr: Transaction, tablePos: number, axis: Axis): Transaction {
  const table = tableRef(tr.doc, tablePos);
  if (!table) return tr;
  const h = currentHeaders(table.node, table.map);
  // Nur die erste Zeile bzw. Spalte anfassen – Kopfzellen anderswo (eingefügtes HTML) bleiben.
  applyHeaders(tr, tablePos, { ...h, [axis]: !h[axis] }, axis);
  return tr;
}

/** Kopfzeile/-spalte der Tabelle; `null`, wenn Kopfzellen auch anderswo stehen (z. B. eingefügtes HTML) – dann nichts anfassen. */
function headersOf({ node, map }: TableRef): Headers | null {
  const headerCell = tableNodeTypes(node.type.schema).header_cell;
  const h = currentHeaders(node, map);
  for (const pos of new Set(map.map)) {
    const c = map.findCell(pos);
    if (node.nodeAt(pos)!.type === headerCell && !(h.row && c.top === 0) && !(h.col && c.left === 0)) return null;
  }
  return h;
}

function applyHeaders(tr: Transaction, tablePos: number, h: Headers | null, only?: Axis) {
  const table = h && tableRef(tr.doc, tablePos);
  if (!h || !table) return;
  const types = tableNodeTypes(table.node.type.schema);
  for (const pos of new Set(table.map.map)) {
    const c = table.map.findCell(pos);
    if (only && (only === 'row' ? c.top : c.left) > 0) continue;
    const cell = table.node.nodeAt(pos)!;
    const type = (h.row && c.top === 0) || (h.col && c.left === 0) ? types.header_cell : types.cell;
    if (cell.type !== type) tr.setNodeMarkup(table.start + pos, type, cell.attrs);
  }
}

// ---------- Breiten und Höhen ----------

/** Gespeicherte Breite je Spalte, 0 = keine eigene. Gelesen aus allen Zeilen, nicht nur aus der ersten. */
export function columnWidths(node: PMNode, map = TableMap.get(node)): number[] {
  const widths = new Array<number>(map.width).fill(0);
  for (const pos of new Set(map.map)) {
    const colwidth = node.nodeAt(pos)!.attrs.colwidth as number[] | null;
    if (!colwidth) continue;
    const { left } = map.findCell(pos);
    colwidth.forEach((w, i) => {
      if (w && !widths[left + i]) widths[left + i] = w;
    });
  }
  return widths;
}

/** Breite aller Spalten setzen (0 = automatisch). Nur Zellen, an denen sich etwas ändert, werden angefasst. */
export function setColumnWidths(tr: Transaction, tablePos: number, widths: number[]): Transaction {
  const table = tableRef(tr.doc, tablePos);
  if (!table) return tr;
  for (const pos of new Set(table.map.map)) {
    const { left, right } = table.map.findCell(pos);
    const { attrs } = table.node.nodeAt(pos)!;
    const slice = widths.slice(left, right).map((w) => Math.round(w || 0));
    const next = slice.some(Boolean) ? slice : null;
    if (JSON.stringify(attrs.colwidth ?? null) !== JSON.stringify(next)) tr.setNodeMarkup(table.start + pos, null, { ...attrs, colwidth: next });
  }
  return tr;
}

const rowPos = (table: TableRef, row: number) => {
  let pos = table.start;
  for (let i = 0; i < row; i++) pos += table.node.child(i).nodeSize;
  return pos;
};

/** Mindesthöhe einer Zeile; `null` = richtet sich nach dem Inhalt. */
export function setRowHeight(tr: Transaction, tablePos: number, row: number, height: number | null): Transaction {
  const table = tableRef(tr.doc, tablePos);
  if (!table || row >= table.node.childCount) return tr;
  const { attrs } = table.node.child(row);
  const next = height && Math.round(Math.min(MAX_ROW_HEIGHT, Math.max(MIN_ROW_HEIGHT, height)));
  return attrs.height === next ? tr : tr.setNodeMarkup(rowPos(table, row), null, { ...attrs, height: next });
}

// ---------- Verschieben, verdoppeln, einfügen ----------

/** Zellen, die in Zeile `row` beginnen, von links nach rechts. */
function rowCells({ map, node, start }: TableRef, row: number) {
  const out: { left: number; pos: number; node: PMNode }[] = [];
  for (let c = 0; c < map.width; c++) {
    const pos = map.map[row * map.width + c];
    const cell = map.findCell(pos);
    if (cell.top === row && cell.left === c) out.push({ left: c, pos: start + pos, node: node.nodeAt(pos)! });
  }
  return out;
}

/** Kopie der Zeilen/Spalten `from`–`to` an Kante `at` einsetzen; mit `cut` verschwindet das Original. */
function transfer(tr: Transaction, table: TableRef, axis: Axis, from: number, to: number, at: number, cut: boolean) {
  const put = (nodes: PMNode[], insertAt: number, start: number, end: number) => {
    const base = tr.mapping.maps.length;
    tr.insert(insertAt, nodes);
    if (!cut) return;
    const mapping = tr.mapping.slice(base);
    tr.delete(mapping.map(start, 1), mapping.map(end, -1));
  };
  if (axis === 'row') {
    const rows: PMNode[] = [];
    for (let i = from; i < to; i++) rows.push(table.node.child(i));
    put(rows, rowPos(table, at), rowPos(table, from), rowPos(table, to));
    return;
  }
  // Von unten nach oben, damit die Positionen der Zeilen darüber gültig bleiben.
  for (let r = table.map.height - 1; r >= 0; r--) {
    const cells = rowCells(table, r);
    const moved = cells.filter((c) => c.left >= from && c.left < to);
    if (!moved.length) continue;
    const next = cells.find((c) => c.left >= at);
    const last = moved[moved.length - 1];
    put(moved.map((c) => c.node), next ? next.pos : rowPos(table, r + 1) - 1, moved[0].pos, last.pos + last.node.nodeSize);
  }
}

/**
 * Zeilen/Spalten `from`–`to` vor die Kante `target` verschieben (gezählt vor dem Verschieben).
 * Liefert den neuen Bereich oder `null`, wenn sich nichts ändert.
 */
export function moveLines(tr: Transaction, tablePos: number, axis: Axis, from: number, to: number, target: number): [number, number] | null {
  const table = tableRef(tr.doc, tablePos);
  if (!table) return null;
  [from, to] = lineRange(table.map, axis, from, to);
  const at = snapCut(table.map, axis, target);
  if (at >= from && at <= to) return null;
  const headers = headersOf(table);
  transfer(tr, table, axis, from, to, at, true);
  applyHeaders(tr, tablePos, headers);
  const begin = at > to ? at - (to - from) : at;
  return [begin, begin + to - from];
}

/** Ziel-Kante, um einen Bereich um eine Stelle zu verschieben – hinter bzw. vor den ganzen Nachbarn. `null` am Rand. */
export function stepTarget(map: TableMap, axis: Axis, from: number, to: number, dir: -1 | 1): number | null {
  [from, to] = lineRange(map, axis, from, to);
  if (dir < 0) return from === 0 ? null : lineRange(map, axis, from - 1, from)[0];
  return to === lineCount(map, axis) ? null : lineRange(map, axis, to, to + 1)[1];
}

/** Zeilen/Spalten direkt dahinter verdoppeln; liefert den Bereich der Kopie. */
export function duplicateLines(tr: Transaction, tablePos: number, axis: Axis, from: number, to: number): [number, number] | null {
  const table = tableRef(tr.doc, tablePos);
  if (!table) return null;
  [from, to] = lineRange(table.map, axis, from, to);
  const headers = headersOf(table);
  transfer(tr, table, axis, from, to, to, false);
  applyHeaders(tr, tablePos, headers);
  return [to, to + to - from];
}

/** Leere Zeile/Spalte vor Kante `index`. Haben alle Spalten eine feste Breite, bekommt die neue die ihrer Nachbarin. */
export function insertLine(tr: Transaction, tablePos: number, axis: Axis, index: number): Transaction {
  const table = tableRef(tr.doc, tablePos);
  if (!table) return tr;
  const headers = headersOf(table);
  const rect = { ...lineRect(table.map, axis, 0, 1), map: table.map, table: table.node, tableStart: table.start };
  if (axis === 'row') addRow(tr, rect, index);
  else {
    const widths = columnWidths(table.node, table.map);
    addColumn(tr, rect, index);
    if (widths.some(Boolean)) {
      widths.splice(index, 0, widths.every(Boolean) ? widths[Math.max(0, index - 1)] : 0);
      setColumnWidths(tr, tablePos, widths);
    }
  }
  applyHeaders(tr, tablePos, headers);
  return tr;
}

// ---------- Verbinden und teilen ----------

/** Zellen im Bereich zu einer verbinden. `null`, wenn es nur eine ist. */
export function mergeRect(state: EditorState, tablePos: number, rect: Rect): Transaction | null {
  const table = tableRef(state.doc, tablePos);
  if (!table) return null;
  const widths = columnWidths(table.node, table.map);
  let out: Transaction | null = null;
  mergeCells(state.apply(selectRect(state.tr, tablePos, rect)), (tr) => (out = tr));
  // Verbinden setzt die Breiten der dazugekommenen Spalten auf 0, die Tabelle würde springen.
  return out && setColumnWidths(replay(state, out), tablePos, widths);
}

/** Verbundene Zelle an der Auswahl wieder in einzelne teilen. */
export function splitSelected(state: EditorState): Transaction | null {
  const sel = selectedTable(state);
  if (!sel) return null;
  const headers = headersOf(sel.table);
  let out: Transaction | null = null;
  splitCell(state, (tr) => (out = tr));
  if (out) applyHeaders(out, sel.table.pos, headers);
  return out;
}

/** Schritte und Auswahl einer Transaktion auf `state` übertragen (dasselbe Dokument, nur andere Auswahl davor). */
function replay(state: EditorState, from: Transaction): Transaction {
  const tr = state.tr;
  for (const step of from.steps) tr.step(step);
  return tr.setSelection(from.selection.map(tr.doc, tr.mapping.slice(tr.mapping.maps.length)));
}

/** Steht die Auswahl auf genau einer verbundenen Zelle? */
export const canSplit = (state: EditorState) => splitCell(state);

/** Mehr als eine Zelle im Bereich? */
export const canMerge = (map: TableMap, rect: Rect) => map.cellsInRect(expandRect(map, rect)).length > 1;

/**
 * Breiten, nachdem Spalte `col` auf `size` gezogen wurde. Die letzte Spalte ändert nur sich selbst. Bei einer
 * Linie dazwischen bleibt eine Tabelle, die auf die Seite (`page`) passt, so lange wie möglich dort: Die Spalten
 * rechts geben Platz ab, die nächste zuerst, und erst wenn alle am Minimum sind, wird die Tabelle breiter. Füllt
 * sie die Seite, bekommt beim Schmalerziehen die Nachbarspalte den frei werdenden Platz.
 */
export function resizeWidths(before: number[], col: number, size: number, page: number): number[] {
  const widths = before.map((w, i) => (i === col ? size : w));
  const total = before.reduce((sum, w) => sum + w, 0);
  // 1 px Spiel für gerundete Messwerte. Breitere Tabellen scrollen ohnehin, dort ändert sich nur die gezogene Spalte.
  if (col === before.length - 1 || total > page + 1) return widths;
  const change = size - before[col];
  if (change < 0) {
    if (total >= page - 1) widths[col + 1] = Math.min(MAX_COL_WIDTH, before[col + 1] - change);
    return widths;
  }
  let over = total + change - Math.max(page, total);
  for (let i = col + 1; i < widths.length && over > 0; i++) {
    const give = Math.min(over, Math.max(0, widths[i] - MIN_COL_WIDTH));
    widths[i] -= give;
    over -= give;
  }
  return widths;
}
