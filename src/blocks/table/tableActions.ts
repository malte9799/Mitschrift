import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import { deleteCellSelection } from '@tiptap/pm/tables';
import type { IconName } from '@/ui/Icon';
import { CTX_SEP, type CtxEntry } from '@/ui/contextMenu';
import { keepTableActive, measuredWidths, selectLines } from './tableDom';
import {
  canMerge,
  canSplit,
  duplicateLines,
  hasHeader,
  insertLine,
  lineCount,
  lineRange,
  lineRect,
  mergeRect,
  moveLines,
  selectedTable,
  selectRect,
  setColumnWidths,
  splitSelected,
  stepTarget,
  tableRef,
  toggleHeader,
  type Axis,
  type Rect,
} from './tableModel';

/** Befehle der Tabelle – dieselben für Griff-Menü, Optionsleiste, Handy-Blatt und Rechtsklick. */
export interface TableAction {
  label: string;
  icon: IconName;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  /** Menü bleibt offen, z. B. um eine Spalte mehrere Plätze weit zu schieben. */
  keepOpen?: boolean;
  run: () => void;
}
export type TableActions = (TableAction | null)[];

function dispatch(editor: Editor, tablePos: number, tr: Transaction | null) {
  if (tr) editor.view.dispatch(tr);
  keepTableActive(editor, tablePos);
}

/** Zeilen bzw. Spalten, in denen die Auswahl steht. */
function current(editor: Editor, axis: Axis) {
  const sel = selectedTable(editor.state);
  if (!sel) return null;
  const { table, rect } = sel;
  const [from, to] = axis === 'row' ? lineRange(table.map, axis, rect.top, rect.bottom) : lineRange(table.map, axis, rect.left, rect.right);
  return { table, from, to };
}

export function lineActions(editor: Editor, axis: Axis): TableActions {
  const cur = current(editor, axis);
  if (!cur) return [];
  const { table, from, to } = cur;
  const { pos, map } = table;
  const n = to - from;
  const row = axis === 'row';
  const back = stepTarget(map, axis, from, to, -1);
  const forth = stepTarget(map, axis, from, to, 1);
  const name = row ? (n > 1 ? `${n} Zeilen` : 'Zeile') : n > 1 ? `${n} Spalten` : 'Spalte';

  /** Ändern und die betroffenen Zeilen/Spalten markieren. */
  const change = (fn: (tr: Transaction) => [number, number] | null) => () => {
    const { tr } = editor.state;
    const range = fn(tr);
    const next = tableRef(tr.doc, pos);
    if (range && next) selectRect(tr, pos, lineRect(next.map, axis, ...range));
    dispatch(editor, pos, range ? tr : null);
  };
  const insert = (index: number) =>
    change((tr) => {
      insertLine(tr, pos, axis, index);
      return [index, index + 1];
    });

  return [
    { label: row ? 'Nach oben verschieben' : 'Nach links verschieben', icon: row ? 'arrowUp' : 'arrowLeft', disabled: back === null, keepOpen: true, run: change((tr) => moveLines(tr, pos, axis, from, to, back!)) },
    { label: row ? 'Nach unten verschieben' : 'Nach rechts verschieben', icon: row ? 'arrowDown' : 'arrowRight', disabled: forth === null, keepOpen: true, run: change((tr) => moveLines(tr, pos, axis, from, to, forth!)) },
    null,
    { label: row ? 'Zeile darüber einfügen' : 'Spalte links einfügen', icon: row ? 'rowAdd' : 'colAdd', run: insert(from) },
    { label: row ? 'Zeile darunter einfügen' : 'Spalte rechts einfügen', icon: row ? 'rowAdd' : 'colAdd', run: insert(to) },
    { label: `${name} duplizieren`, icon: 'copy', run: change((tr) => duplicateLines(tr, pos, axis, from, to)) },
    ...(from === 0 ? [null, headerAction(editor, pos, axis)] : []),
    null,
    {
      label: 'Inhalt leeren',
      icon: 'x',
      run: () => {
        selectLines(editor, axis);
        deleteCellSelection(editor.state, editor.view.dispatch);
        keepTableActive(editor, pos);
      },
    },
    {
      label: `${name} löschen`,
      icon: row ? 'rowDel' : 'colDel',
      danger: true,
      disabled: n === lineCount(map, axis),
      run: () => {
        if (row) editor.commands.deleteRow();
        else editor.commands.deleteColumn();
        keepTableActive(editor, pos);
      },
    },
  ];
}

function headerAction(editor: Editor, pos: number, axis: Axis): TableAction {
  const table = tableRef(editor.state.doc, pos);
  return {
    label: axis === 'row' ? 'Kopfzeile' : 'Kopfspalte',
    icon: axis === 'row' ? 'headerRow' : 'headerCol',
    checked: !!table && hasHeader(table, axis),
    keepOpen: true,
    run: () => dispatch(editor, pos, toggleHeader(editor.state.tr, pos, axis)),
  };
}

/** Bereich der Auswahl zu einer Zelle verbinden. */
export function mergeSelection(editor: Editor, grow?: Partial<Rect>) {
  const sel = selectedTable(editor.state);
  if (sel) dispatch(editor, sel.table.pos, mergeRect(editor.state, sel.table.pos, { ...sel.rect, ...grow }));
}

export function splitSelection(editor: Editor) {
  const sel = selectedTable(editor.state);
  if (sel) dispatch(editor, sel.table.pos, splitSelected(editor.state));
}

export function selectionCanMerge(editor: Editor): boolean {
  const sel = selectedTable(editor.state);
  return !!sel && canMerge(sel.table.map, sel.rect);
}

/** Einzelne Zelle: mit Nachbarn verbinden geht auch ohne vorher mehrere auszuwählen. */
export function cellActions(editor: Editor): TableActions {
  const sel = selectedTable(editor.state);
  if (!sel) return [];
  const { rect, table } = sel;
  const merge: TableAction[] = canMerge(table.map, rect)
    ? [{ label: 'Zellen verbinden', icon: 'cellMerge', run: () => mergeSelection(editor) }]
    : [
        { label: 'Mit rechter Zelle verbinden', icon: 'cellMerge', disabled: rect.right >= table.map.width, run: () => mergeSelection(editor, { right: rect.right + 1 }) },
        { label: 'Mit unterer Zelle verbinden', icon: 'cellMerge', disabled: rect.bottom >= table.map.height, run: () => mergeSelection(editor, { bottom: rect.bottom + 1 }) },
      ];
  return [...merge, { label: 'Zelle teilen', icon: 'cellSplit', disabled: !canSplit(editor.state), run: () => splitSelection(editor) }];
}

/** Einstellungen der ganzen Tabelle. */
export function tableActions(editor: Editor, pos: number): TableActions {
  const table = tableRef(editor.state.doc, pos);
  if (!table) return [];
  const widths = (fn: (now: number[]) => number[]) => () => {
    const now = measuredWidths(editor.view, table);
    dispatch(editor, pos, now && setColumnWidths(editor.state.tr, pos, fn(now)));
  };
  return [
    headerAction(editor, pos, 'row'),
    headerAction(editor, pos, 'col'),
    null,
    { label: 'Spalten gleich breit', icon: 'distH', disabled: table.map.width < 2, run: widths((now) => now.map(() => now.reduce((a, b) => a + b, 0) / now.length)) },
    { label: 'An Seitenbreite anpassen', icon: 'fit', run: widths((now) => now.map(() => 0)) },
  ];
}

/** Zeile bzw. Spalte am Ende anhängen. */
export function appendLine(editor: Editor, pos: number, axis: Axis) {
  const table = tableRef(editor.state.doc, pos);
  if (table) editor.view.dispatch(insertLine(editor.state.tr, pos, axis, lineCount(table.map, axis)));
}

/** Zeile bzw. Spalte hinter der Auswahl einfügen; die Schreibmarke bleibt, wo sie ist. */
export function insertAfterSelection(editor: Editor, axis: Axis) {
  const cur = current(editor, axis);
  if (cur) dispatch(editor, cur.table.pos, insertLine(editor.state.tr, cur.table.pos, axis, cur.to));
}

/** Einträge fürs Kontextmenü, wenn die Schreibmarke in einer Tabelle steht. */
export function tableContextEntries(editor: Editor): CtxEntry[] {
  const sel = selectedTable(editor.state);
  if (!sel) return [];
  const entries = (list: TableActions): CtxEntry[] =>
    list.map((a) => (a ? { label: a.label, disabled: a.disabled, danger: a.danger, checked: a.checked, action: a.run } : CTX_SEP));
  return [
    { label: 'Zeile', submenu: entries(lineActions(editor, 'row')) },
    { label: 'Spalte', submenu: entries(lineActions(editor, 'col')) },
    { label: 'Zellen', submenu: entries(cellActions(editor)) },
    { label: 'Tabelle', submenu: entries(tableActions(editor, sel.table.pos)) },
  ];
}

