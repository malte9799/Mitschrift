// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it, vi } from 'vitest';
import { rowsInDrag, setChecked } from './taskCheck';

vi.mock('./taskDueDate', () => ({ syncCompleted: vi.fn() }));

const rows = [0, 30, 60, 90].map((top) => ({ top, bottom: top + 24 }));

describe('rowsInDrag', () => {
  it('nimmt beim Ziehen nach unten jede erreichte Zeile mit, auch übersprungene', () => {
    expect(rowsInDrag(rows, 1, 35)).toEqual([1]);
    expect(rowsInDrag(rows, 1, 95)).toEqual([1, 2, 3]);
  });
  it('nimmt beim Ziehen nach oben jede erreichte Zeile mit', () => {
    expect(rowsInDrag(rows, 2, 10)).toEqual([0, 1, 2]);
  });
  it('behält die Startzeile, wenn der Zeiger in der Lücke daneben liegt', () => {
    expect(rowsInDrag(rows, 1, 27)).toEqual([1]);
    expect(rowsInDrag(rows, 1, 57)).toEqual([1]);
  });
});

describe('setChecked', () => {
  it('ändert nur abweichende Zeilen und lässt sich in einem Schritt zurücknehmen', () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit, TaskList, TaskItem],
      content: '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>a</p></li><li data-type="taskItem"><p>b</p></li></ul>',
    });
    const positions: number[] = [];
    editor.state.doc.descendants((n, pos) => void (n.type.name === 'taskItem' && positions.push(pos)));
    const checked = () => editor.getJSON().content![0].content!.map((n) => (n as { attrs?: { checked?: boolean } }).attrs?.checked);

    expect(setChecked(editor, new Map(positions.map((p) => [p, true])))).toEqual([positions[1]]);
    expect(checked()).toEqual([true, true]);
    editor.commands.undo();
    expect(checked()).toEqual([true, false]);
    editor.destroy();
  });
});
