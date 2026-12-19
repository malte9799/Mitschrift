import { describe, expect, it } from 'vitest';
import type { Editor } from '@tiptap/core';
import { Schema } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { inkToJSON, newPage, pageDims, strokeBounds, type InkPage, type InkStroke } from './model';
import { addPageAfter, addStrokes, deletePages, duplicatePages, movePages, noteInkRef, patchPage, readInk, setPageAttrs } from './ops';

const attrs = (names: string[]) => Object.fromEntries(names.map((n) => [n, { default: null }]));
const schema = new Schema({
  nodes: {
    doc: { content: 'ink' },
    text: {},
    ink: { content: 'inkPage+' },
    inkPage: { content: 'inkStroke*', attrs: attrs(['id', 'template', 'size', 'orientation', 'color', 'w', 'h', 'bg']) },
    inkStroke: { attrs: attrs(['id', 'tool', 'color', 'width', 'pts', 'shape']) },
  },
});

const stroke = (id: string, pts = [10, 10, 0.5, 50, 50, 0.5]): InkStroke => ({ id, tool: 'ball', color: '#000000', width: 2, pts });
const page = (id: string, extra: Partial<InkPage> = {}): InkPage => ({ ...newPage(), id, ...extra });

/** Nur das, was die Operationen vom Editor brauchen. */
function setup(pages: InkPage[]) {
  let state = EditorState.create({ doc: schema.nodeFromJSON({ type: 'doc', content: [inkToJSON({ pages })] }), plugins: [history()] });
  const dispatch = (tr: Transaction) => void (state = state.apply(tr));
  const editor = {
    isDestroyed: false,
    isEditable: true,
    schema,
    view: { dispatch },
    get state() {
      return state;
    },
  } as unknown as Editor;
  const ref = noteInkRef(editor);
  return { ref, ids: () => readInk(ref)!.pages.map((p) => p.id), pages: () => readInk(ref)!.pages, undo: () => undo(state, dispatch) };
}

describe('Seiten ordnen', () => {
  const abcd = () => setup(['a', 'b', 'c', 'd'].map((id) => page(id)));

  it('verschiebt vor die Zielseite, nach hinten wie nach vorn', () => {
    let t = abcd();
    movePages(t.ref, [0], 3);
    expect(t.ids()).toEqual(['b', 'c', 'a', 'd']);
    t = abcd();
    movePages(t.ref, [3], 1);
    expect(t.ids()).toEqual(['a', 'd', 'b', 'c']);
    t = abcd();
    movePages(t.ref, [0, 2], 4);
    expect(t.ids()).toEqual(['b', 'd', 'a', 'c']);
  });

  it('meldet, wenn sich nichts ändert', () => {
    expect(movePages(abcd().ref, [1], 1)).toBe(false);
  });

  it('dupliziert mit neuen Kennungen hinter die Auswahl', () => {
    const t = setup([page('a', { strokes: [stroke('s')] }), page('b')]);
    const [copy] = duplicatePages(t.ref, [0]);
    expect(t.ids()).toEqual(['a', copy, 'b']);
    expect(t.pages()[1].strokes[0].id).not.toBe('s');
  });

  it('behält beim Löschen aller Seiten eine leere', () => {
    const t = setup([page('a', { strokes: [stroke('s')] }), page('b')]);
    deletePages(t.ref, [0, 1]);
    expect(t.pages()).toHaveLength(1);
    expect(t.pages()[0].strokes).toEqual([]);
  });

  it('neue Seite übernimmt das Papier, aber nicht den PDF-Hintergrund', () => {
    const t = setup([page('a', { template: 'grid', size: 'custom', w: 300, h: 200, bg: 'asset:x' })]);
    addPageAfter(t.ref, 0);
    expect(t.pages()[1]).toMatchObject({ template: 'grid', w: 300, h: 200, bg: '' });
  });
});

describe('Rückgängig', () => {
  it('nimmt schnell geschriebene Striche einzeln zurück', () => {
    const t = setup([page('a')]);
    addStrokes(t.ref, 0, [stroke('s1')]);
    addStrokes(t.ref, 0, [stroke('s2')]);
    t.undo();
    expect(t.pages()[0].strokes.map((s) => s.id)).toEqual(['s1']);
  });

  it('nimmt eine Änderung an allen Seiten in einem Schritt zurück', () => {
    const t = setup([page('a', { strokes: [stroke('s', [500, 700, 0.5, 580, 820, 0.5])] }), page('b')]);
    setPageAttrs(t.ref, -1, { size: 'a5' });
    expect(t.pages().map((p) => p.size)).toEqual(['a5', 'a5']);
    t.undo();
    expect(t.pages().map((p) => p.size)).toEqual(['a4', 'a4']);
  });
});

describe('Seite umstellen', () => {
  it('behält die Größe einer PDF-Seite', () => {
    const p = page('a', { size: 'custom', w: 300, h: 200, bg: 'asset:x' });
    expect(pageDims(patchPage(p, { size: 'a4', orientation: 'landscape' }))).toEqual(pageDims(p));
  });

  it('dreht eigene Formate', () => {
    const p = page('a', { size: 'custom', w: 300, h: 200, orientation: 'landscape' });
    expect(pageDims(patchPage(p, { orientation: 'portrait' }))).toEqual({ w: 200, h: 300 });
  });

  it('holt Tinte auf die kleinere Seite', () => {
    const next = patchPage(page('a', { strokes: [stroke('s', [500, 700, 0.5, 580, 820, 0.5])] }), { size: 'a5' });
    const box = strokeBounds(next.strokes[0]);
    expect(box.x + box.w).toBeLessThanOrEqual(pageDims(next).w + 1);
    expect(box.y + box.h).toBeLessThanOrEqual(pageDims(next).h + 1);
  });
});
