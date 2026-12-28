import { getSchema, Node } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import { describe, expect, it } from 'vitest';
import { tableExtensions } from './tableExtensions';
import { columnWidths, duplicateLines, insertLine, lineRange, mergeRect, moveLines, selectRect, setColumnWidths, setRowHeight, splitSelected, stepTarget, toggleHeader, resizeWidths } from './tableModel';

const schema = getSchema([
  Node.create({ name: 'doc', topNode: true, content: 'block+' }),
  Node.create({ name: 'paragraph', group: 'block', content: 'inline*', renderHTML: () => ['p', 0] }),
  Node.create({ name: 'text', group: 'inline' }),
  ...tableExtensions,
]);

/** `A` Zelle, `#A` Kopfzelle, `A:2x1` über 2 Spalten und 1 Zeile. */
function make(...rows: string[]): EditorState {
  const cell = (spec: string) => {
    const [, head, text, cs = '1', rs = '1'] = /^(#?)(\w+)(?::(\d)x(\d))?$/.exec(spec)!;
    return {
      type: head ? 'tableHeader' : 'tableCell',
      attrs: { colspan: Number(cs), rowspan: Number(rs) },
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    };
  };
  const table = { type: 'table', content: rows.map((r) => ({ type: 'tableRow', content: r.split(' ').filter(Boolean).map(cell) })) };
  return EditorState.create({ doc: schema.nodeFromJSON({ type: 'doc', content: [table, { type: 'paragraph' }] }) });
}

/** Raster mit dem Text jeder Stelle; prüft nebenbei, dass die Tabelle heil ist. */
function grid(doc: PMNode): string[] {
  doc.check();
  const table = doc.firstChild!;
  const map = TableMap.get(table);
  expect(map.problems).toBeNull();
  return Array.from({ length: map.height }, (_, r) =>
    Array.from({ length: map.width }, (_, c) => {
      const cell = table.nodeAt(map.map[r * map.width + c])!;
      return (cell.type.name === 'tableHeader' ? '#' : '') + (cell.textContent || '_');
    }).join(' '),
  );
}

const map = (s: EditorState) => TableMap.get(s.doc.firstChild!);

describe('Verschieben', () => {
  it('verschiebt Spalten in beide Richtungen, Breiten wandern mit', () => {
    const s = make('A B C', 'D E F');
    const tr = setColumnWidths(s.tr, 0, [100, 200, 300]);
    expect(moveLines(tr, 0, 'col', 0, 1, 3)).toEqual([2, 3]);
    expect(grid(tr.doc)).toEqual(['B C A', 'E F D']);
    expect(columnWidths(tr.doc.firstChild!)).toEqual([200, 300, 100]);
    expect(moveLines(tr, 0, 'col', 2, 3, 0)).toEqual([0, 1]);
    expect(grid(tr.doc)).toEqual(['A B C', 'D E F']);
  });

  it('verschiebt Zeilen samt Höhe', () => {
    const s = make('A B', 'C D', 'E F');
    const tr = setRowHeight(s.tr, 0, 0, 90);
    expect(moveLines(tr, 0, 'row', 0, 1, 2)).toEqual([1, 2]);
    expect(grid(tr.doc)).toEqual(['C D', 'A B', 'E F']);
    expect(tr.doc.firstChild!.child(1).attrs.height).toBe(90);
  });

  it('ändert nichts, wenn das Ziel der eigene Platz ist', () => {
    const s = make('A B C');
    for (const target of [1, 2]) {
      const tr = s.tr;
      expect(moveLines(tr, 0, 'col', 1, 2, target)).toBeNull();
      expect(tr.docChanged).toBe(false);
    }
  });

  it('lässt Kopfzeile und Kopfspalte an ihrem Platz', () => {
    const rows = make('#A #B', 'C D', 'E F').tr;
    moveLines(rows, 0, 'row', 0, 1, 2);
    expect(grid(rows.doc)).toEqual(['#C #D', 'A B', 'E F']);
    const cols = make('#A #B #C', '#D E F').tr;
    moveLines(cols, 0, 'col', 0, 1, 3);
    expect(grid(cols.doc)).toEqual(['#B #C #A', '#E F D']);
  });

  it('nimmt verbundene Zellen als Ganzes mit und zerschneidet keine', () => {
    const s = make('A B:2x1 C', 'D E F G');
    expect(lineRange(map(s), 'col', 1, 2)).toEqual([1, 3]);
    const tr = s.tr;
    moveLines(tr, 0, 'col', 2, 3, 0);
    expect(grid(tr.doc)).toEqual(['B B A C', 'E F D G']);
    const over = make('A B:2x1 C', 'D E F G').tr;
    // Ziel mitten in B rastet an der Kante davor ein, dort steht A schon.
    expect(moveLines(over, 0, 'col', 3, 4, 2)).toEqual([1, 2]);
    expect(grid(over.doc)).toEqual(['A C B B', 'D G E F']);
  });

  it('kommt mit Zellen über mehrere Zeilen zurecht', () => {
    const s = make('A:1x2 B', 'C', 'D E');
    const rows = s.tr;
    moveLines(rows, 0, 'row', 1, 2, 3);
    expect(grid(rows.doc)).toEqual(['D E', 'A B', 'A C']);
    const cols = s.tr;
    moveLines(cols, 0, 'col', 0, 1, 2);
    expect(grid(cols.doc)).toEqual(['B A', 'C A', 'E D']);
  });

  it('schrittweise: springt über den ganzen Nachbarn, am Rand geht es nicht weiter', () => {
    const s = make('A B:2x1 C', 'D E F G');
    expect(stepTarget(map(s), 'col', 0, 1, 1)).toBe(3);
    expect(stepTarget(map(s), 'col', 3, 4, -1)).toBe(1);
    expect(stepTarget(map(s), 'col', 0, 1, -1)).toBeNull();
    expect(stepTarget(map(s), 'col', 3, 4, 1)).toBeNull();
  });
});

describe('Breiten', () => {
  it('setzt nur Zellen, an denen sich etwas ändert', () => {
    const s = make('A B', 'C D');
    const tr = setColumnWidths(s.tr, 0, [120, 80]);
    const steps = tr.steps.length;
    setColumnWidths(tr, 0, [150, 80]);
    expect(tr.steps.length - steps).toBe(2);
    expect(columnWidths(tr.doc.firstChild!)).toEqual([150, 80]);
    setColumnWidths(tr, 0, [0, 0]);
    expect(tr.doc.firstChild!.firstChild!.firstChild!.attrs.colwidth).toBeNull();
  });

  it('eine neue Spalte lässt die anderen Breiten in Ruhe', () => {
    const tr = setColumnWidths(make('A B:2x1', 'C D E').tr, 0, [100, 200, 300]);
    insertLine(tr, 0, 'col', 2);
    expect(columnWidths(tr.doc.firstChild!)).toEqual([100, 200, 200, 300]);
    expect(grid(tr.doc)).toEqual(['A B B B', 'C D _ E']);
  });
});

describe('Einfügen und verdoppeln', () => {
  it('eine Zeile über der Kopfzeile wird zur neuen Kopfzeile', () => {
    const tr = insertLine(make('#A #B', 'C D').tr, 0, 'row', 0);
    expect(grid(tr.doc)).toEqual(['#_ #_', 'A B', 'C D']);
  });

  it('verdoppelt Zeilen und Spalten', () => {
    const rows = make('#A #B', 'C D').tr;
    expect(duplicateLines(rows, 0, 'row', 0, 1)).toEqual([1, 2]);
    expect(grid(rows.doc)).toEqual(['#A #B', 'A B', 'C D']);
    const cols = make('A B:2x1 C', 'D E F G').tr;
    expect(duplicateLines(cols, 0, 'col', 1, 2)).toEqual([3, 5]);
    expect(grid(cols.doc)).toEqual(['A B B B B C', 'D E F E F G']);
  });
});

describe('Kopfzeile und Kopfspalte', () => {
  it('schaltet beide unabhängig voneinander', () => {
    const tr = toggleHeader(make('#A #B', 'C D').tr, 0, 'col');
    expect(grid(tr.doc)).toEqual(['#A #B', '#C D']);
    toggleHeader(tr, 0, 'row');
    expect(grid(tr.doc)).toEqual(['#A B', '#C D']);
    toggleHeader(tr, 0, 'col');
    expect(grid(tr.doc)).toEqual(['A B', 'C D']);
  });
});

describe('Kopf in Sonderfällen', () => {
  it('lässt sich bei nur einer Zeile auch wieder abschalten', () => {
    const tr = toggleHeader(make('A B').tr, 0, 'col');
    expect(grid(tr.doc)).toEqual(['#A B']);
    toggleHeader(tr, 0, 'col');
    expect(grid(tr.doc)).toEqual(['A B']);
  });

  it('lässt Kopfzellen an anderer Stelle stehen', () => {
    const tr = toggleHeader(make('#A #B', 'C D', '#E #F').tr, 0, 'row');
    expect(grid(tr.doc)).toEqual(['A B', 'C D', '#E #F']);
  });
});

describe('Verbinden und teilen', () => {
  it('behält Breiten beim Verbinden und stellt beim Teilen alles wieder her', () => {
    let s = make('#A #B #C', 'D E F');
    s = s.apply(setColumnWidths(s.tr, 0, [100, 200, 300]));
    s = s.apply(mergeRect(s, 0, { left: 0, right: 2, top: 0, bottom: 2 })!);
    expect(columnWidths(s.doc.firstChild!)).toEqual([100, 200, 300]);
    expect(grid(s.doc)).toEqual(['#ABDE #ABDE #C', '#ABDE #ABDE F']);
    expect(s.selection).toBeInstanceOf(CellSelection);
    s = s.apply(splitSelected(s)!);
    expect(grid(s.doc)).toEqual(['#ABDE #_ #C', '_ _ F']);
    expect(columnWidths(s.doc.firstChild!)).toEqual([100, 200, 300]);
  });

  it('erweitert die Auswahl auf ganze Zellen', () => {
    const s = make('A B:2x1', 'C D E');
    const tr = selectRect(s.tr, 0, { left: 0, right: 2, top: 0, bottom: 2 });
    const cells: string[] = [];
    (tr.selection as CellSelection).forEachCell((c) => cells.push(c.textContent));
    expect(cells.sort()).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(mergeRect(s, 0, { left: 0, right: 1, top: 0, bottom: 1 })).toBeNull();
  });

  it('teilt auch mit bloßer Schreibmarke in der Zelle', () => {
    let s = make('A:2x1', 'B C');
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, 4)));
    expect(grid(s.apply(splitSelected(s)!).doc)).toEqual(['A _', 'B C']);
  });
});

describe('resizeWidths', () => {
  const full = [200, 200, 200];
  it('Linie mitten in voller Tabelle: erst die Nachbarn, dann wird sie breiter', () => {
    expect(resizeWidths(full, 0, 300, 600)).toEqual([300, 100, 200]);
    expect(resizeWidths(full, 0, 450, 600)).toEqual([450, 48, 102]);
    expect(resizeWidths(full, 0, 600, 600)).toEqual([600, 48, 48]);
  });
  it('schmaler ziehen gibt den Platz an die Nachbarspalte', () => {
    expect(resizeWidths(full, 0, 150, 600)).toEqual([150, 250, 200]);
  });
  it('schmale Tabelle wächst erst bis zur Seitenbreite', () => {
    expect(resizeWidths([100, 100, 100], 0, 250, 600)).toEqual([250, 100, 100]);
    expect(resizeWidths([100, 100, 100], 0, 450, 600)).toEqual([450, 50, 100]);
  });
  it('letzte Spalte und überbreite Tabellen ändern nur eine Spalte', () => {
    expect(resizeWidths(full, 2, 300, 600)).toEqual([200, 200, 300]);
    expect(resizeWidths([400, 400], 0, 300, 600)).toEqual([300, 400]);
  });
});
