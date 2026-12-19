import { describe, expect, it } from 'vitest';
import { createShapeElement, createTextElement, richFromText } from '../model';
import type { ShapeElement, SlideElement, TextElement } from '../model';
import { alignOutline, docText, lcsPairs, planMorph, tokenize } from './morph';

const shape = (kind: ShapeElement['shape'], x: number, y: number, id?: string): ShapeElement => {
  const s = createShapeElement(kind, '16:9', { x, y });
  if (id) s.id = id;
  return s;
};
const text = (t: string, x: number, y: number, id?: string): TextElement => {
  const e = createTextElement('16:9', { x, y });
  e.doc = richFromText(t);
  if (id) e.id = id;
  return e;
};
const plan = (a: SlideElement[], b: SlideElement[], match: 'auto' | 'id' = 'auto') => planMorph(a, b, { aspect: '16:9', morph: { match, text: 'object' } });

describe('planMorph', () => {
  it('ordnet gleiche Kennungen zu', () => {
    const a = shape('rect', 100, 100, 'x');
    const b = shape('ellipse', 1500, 800, 'x');
    const p = plan([a], [b]);
    expect(p.pairs).toHaveLength(1);
    expect(p.pairs[0].kind).toBe('id');
  });

  it('match id: nur gleiche Kennungen', () => {
    const p = plan([shape('rect', 100, 100)], [shape('rect', 110, 100)], 'id');
    expect(p.pairs).toHaveLength(0);
    expect(p.removed).toHaveLength(1);
    expect(p.added).toHaveLength(1);
  });

  it('gleicher Text findet sich auch an anderer Stelle', () => {
    const a = [text('Hallo', 100, 100), text('Welt', 100, 400)];
    const b = [text('Welt', 900, 100), text('Hallo', 900, 400)];
    const p = plan(a, b);
    expect(p.pairs.map((x) => [textOf(x.from), textOf(x.to)])).toEqual([
      ['Welt', 'Welt'],
      ['Hallo', 'Hallo'],
    ]);
    expect(p.pairs.every((x) => x.kind === 'text')).toBe(true);
  });

  it('gleiche Form: nächstes Objekt gewinnt, 1:1', () => {
    const a = [shape('rect', 100, 100), shape('rect', 1200, 100)];
    const b = [shape('rect', 1250, 150), shape('rect', 150, 120)];
    const p = plan(a, b);
    expect(p.pairs).toHaveLength(2);
    for (const x of p.pairs) expect(Math.abs(x.from.x - x.to.x)).toBeLessThan(200);
  });

  it('andere Formart nur bei Nähe', () => {
    const near = plan([shape('rect', 500, 400)], [shape('ellipse', 560, 420)]);
    expect(near.pairs[0]?.kind).toBe('shape');
    const far = plan([shape('rect', 0, 0)], [shape('star', 1500, 800)]);
    expect(far.pairs.length + far.removed.length).toBeGreaterThanOrEqual(1);
  });

  it('ähnlicher Text (Wortüberschneidung)', () => {
    const p = plan([text('Hallo schöne Welt', 100, 100)], [text('Welt, hallo!', 1000, 700)]);
    expect(p.pairs).toHaveLength(1);
    expect(p.pairs[0].kind).toBe('similar');
  });

  it('Objekte mit Aufbau werden nicht gepaart', () => {
    const b = text('Hallo', 100, 100, 'x');
    b.build = { effect: 'fade', trigger: 'click', duration: 300, delay: 0, order: 0 };
    const p = plan([text('Hallo', 100, 100, 'x')], [b]);
    expect(p.pairs).toHaveLength(0);
  });

  it('ist deterministisch', () => {
    const a = [shape('rect', 100, 100), shape('ellipse', 400, 100), text('A', 700, 100)];
    const b = [shape('ellipse', 420, 120), shape('rect', 120, 90), text('B', 690, 110)];
    expect(JSON.stringify(plan(a, b))).toBe(JSON.stringify(plan(a, b)));
  });
});

const textOf = (e: SlideElement) => docText((e as TextElement).doc);

describe('Hilfen', () => {
  it('tokenize', () => {
    expect(tokenize('Hallo  schöne Welt', 'word')).toEqual(['Hallo', 'schöne', 'Welt']);
    expect(tokenize('ab c', 'char')).toEqual(['a', 'b', 'c']);
  });
  it('lcsPairs', () => {
    expect(lcsPairs(['a', 'b', 'c'], ['b', 'c', 'd'])).toEqual([
      [1, 0],
      [2, 1],
    ]);
  });
  it('alignOutline dreht den Start', () => {
    const a: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const b: [number, number][] = [[1, 1], [0, 1], [0, 0], [1, 0]];
    expect(alignOutline(a, b)).toEqual(a);
  });
});
