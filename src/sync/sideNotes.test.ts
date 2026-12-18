import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Schema } from '@tiptap/pm/model';
import { mergeSideNotes, sideNoteMap } from './sideNotes';
import { parseSideNotes, SIDE_NOTE_LIMITS } from '@/editor/sideNotes/model';

const schema = new Schema({ nodes: { doc: { content: 'paragraph+' }, paragraph: { content: 'text*', toDOM: () => ['p', 0] }, text: {} } });
const pmDoc = schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'eins' }] }] });
const note = (id: string, body = 'x') => ({ id, pos: 0, dy: 0, side: 'right' as const, style: 'card' as const, color: 'yellow' as const, title: '', body, tags: [] });

describe('mergeSideNotes mit Fremddaten', () => {
  it('wirft nie bei Müll in der Map und überspringt ihn', () => {
    const y = new Y.Doc();
    const m = sideNoteMap(y) as unknown as Y.Map<unknown>;
    m.set('str', 'text');
    m.set('num', 5);
    m.set('arr', [1]);
    m.set('ok', note('ok', 'gut'));
    expect(() => mergeSideNotes([], y, pmDoc)).not.toThrow();
    expect(mergeSideNotes([], y, pmDoc).map((n) => n.id)).toEqual(['ok']);
  });

  it('behält die lokale Notiz, wenn der Fremdwert unbrauchbar ist', () => {
    const y = new Y.Doc();
    (sideNoteMap(y) as unknown as Y.Map<unknown>).set('a', 42);
    expect(mergeSideNotes([note('a', 'lokal')], y, pmDoc)).toMatchObject([{ id: 'a', body: 'lokal' }]);
  });
});

describe('parseSideNotes', () => {
  it('Prototyp-Namen sind keine Farben', () => {
    for (const color of ['constructor', 'toString', '__proto__']) expect(parseSideNotes([{ id: 'a', color }])[0].color).toBe('yellow');
  });

  it('nicht endliche Zahlen fallen auf 0', () => {
    const [n] = parseSideNotes([{ id: 'a', pos: Infinity, dy: Infinity }]);
    expect(n.pos).toBe(0);
    expect(n.dy).toBe(0);
  });

  it('kürzt lange Texte und Tags und begrenzt die Anzahl, ohne zu werfen', () => {
    const L = SIDE_NOTE_LIMITS;
    const [n] = parseSideNotes([{ id: 'a', comment: true, body: 'b'.repeat(L.body + 5), title: 't'.repeat(L.title + 5), quote: 'q'.repeat(L.quote + 5), tags: Array.from({ length: L.tags + 10 }, () => 'g'.repeat(L.tag + 5)) }]);
    expect(n.body).toHaveLength(L.body);
    expect(n.title).toHaveLength(L.title);
    expect(n.quote).toHaveLength(L.quote);
    expect(n.tags).toHaveLength(L.tags);
    expect(n.tags[0]).toHaveLength(L.tag);
    expect(parseSideNotes(Array.from({ length: L.count + 50 }, (_, i) => ({ id: `i${i}` })))).toHaveLength(L.count);
  });
});
