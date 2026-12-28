import { TableKit, TableRow, TableView } from '@tiptap/extension-table';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { AUTO_COL_WIDTH, columnWidths } from './tableModel';
import { watchTableReveal } from './tableReveal';

/**
 * Spaltenbreiten auf `<colgroup>` und Tabelle übertragen. Haben alle Spalten eine Breite, ist die Tabelle genau
 * so breit wie ihre Summe; sonst füllt sie die Seite und Spalten ohne Breite teilen sich den Rest.
 */
export function layoutColumns(table: HTMLTableElement, widths: number[]) {
  const colgroup = table.querySelector('colgroup')!;
  while (colgroup.childElementCount > widths.length) colgroup.lastElementChild!.remove();
  while (colgroup.childElementCount < widths.length) colgroup.appendChild(document.createElement('col'));
  widths.forEach((w, i) => {
    const col = colgroup.children[i] as HTMLTableColElement;
    col.style.width = w ? `${w}px` : '';
    col.style.minWidth = w ? '' : `${AUTO_COL_WIDTH}px`;
  });
  const total = widths.reduce((sum, w) => sum + (w || AUTO_COL_WIDTH), 0);
  const fixed = widths.length > 0 && widths.every(Boolean);
  table.style.width = fixed ? `${total}px` : '';
  table.style.minWidth = fixed ? '' : `${total}px`;
}

/**
 * Tiptaps Tabellenansicht liest Breiten nur aus der ersten Zeile und lässt alte Breiten stehen, wenn eine
 * Spalte wieder automatisch wird (z. B. nach Rückgängig). Hier zählt immer der aktuelle Stand aller Zeilen.
 */
class NoteTableView extends TableView {
  private unwatch: () => void;
  constructor(node: PMNode, cellMinWidth: number, view?: EditorView, attrs?: Record<string, unknown>) {
    super(node, cellMinWidth, view, attrs);
    layoutColumns(this.table, columnWidths(node));
    this.unwatch = watchTableReveal(this.dom as HTMLElement, this.table);
  }
  destroy() {
    this.unwatch();
  }
  update(node: PMNode) {
    if (!node.sameMarkup(this.node)) return false;
    this.node = node;
    layoutColumns(this.table, columnWidths(node));
    return true;
  }
}

/** Zeile mit optionaler Mindesthöhe. */
const NoteTableRow = TableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      height: {
        default: null,
        // Nur die eigene Angabe lesen – Zeilenhöhen aus eingefügten Excel-/Web-Tabellen sollen nicht mitkommen.
        parseHTML: (el) => Number(el.getAttribute('data-height')) || null,
        renderHTML: ({ height }) => (height ? { 'data-height': height, style: `height:${Number(height)}px` } : {}),
      },
    };
  },
});

/**
 * Tabellen. Das Ziehen von Breiten übernimmt `TableControls` (Maus und Finger); das Plugin von ProseMirror
 * kann nur Maus und verschiebt Nachbarspalten mit, deshalb `resizable: false`.
 */
export const tableExtensions = [
  TableKit.configure({ table: { resizable: false, cellMinWidth: AUTO_COL_WIDTH, View: NoteTableView }, tableRow: false }),
  NoteTableRow,
];
