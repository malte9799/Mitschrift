import { describe, expect, it } from 'vitest';
import { decodePoints, encodePoints, eraseFromStroke, inkFromContent, inkNoteContent, inkToJSON, inkFromJSON, isInkContent, newPage, strokeHit, strokeInLasso, type InkStroke } from './model';
import { pageToSvg } from './render';

const stroke = (pts: number[], extra: Partial<InkStroke> = {}): InkStroke => ({ id: 's1', tool: 'ball', color: '#000000', width: 2, pts, ...extra });

describe('Punkt-Kodierung', () => {
  it('rundet auf 0,1 pt und 1/255 Druck und kommt verlustarm zurück', () => {
    const pts = [10.04, 20.06, 0.5, 11.5, 19.9, 0.73, -3.21, 900.55, 1, 0, 0, 0];
    const back = decodePoints(encodePoints(pts));
    expect(back).toHaveLength(pts.length);
    back.forEach((v, i) => expect(Math.abs(v - pts[i])).toBeLessThan(i % 3 === 2 ? 1 / 255 + 1e-9 : 0.051));
  });
  it('ist kompakt (≈ 3–5 Zeichen je Punkt bei Schrift)', () => {
    const pts: number[] = [];
    for (let i = 0; i < 200; i++) pts.push(100 + i * 0.8, 200 + Math.sin(i / 5) * 6, 0.4 + (i % 10) / 50);
    expect(encodePoints(pts).length).toBeLessThan(200 * 6);
  });
  it('verträgt kaputte Eingaben', () => {
    expect(decodePoints('')).toEqual([]);
    expect(decodePoints('!!!')).toEqual([]);
  });
});

describe('Notizinhalt', () => {
  it('neue Handschrift-Notiz wird erkannt und gelesen', () => {
    const c = inkNoteContent({ template: 'grid' });
    expect(isInkContent(c)).toBe(true);
    expect(isInkContent(JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'ink' }] }] }))).toBe(false);
    const doc = inkFromContent(c)!;
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0].template).toBe('grid');
  });
  it('JSON-Rundreise mit Strichen', () => {
    const page = { ...newPage(), strokes: [stroke([1, 2, 0.5, 3, 4, 0.5], { tool: 'highlighter', shape: true })] };
    const back = inkFromJSON(inkToJSON({ pages: [page] }));
    const s = back.pages[0].strokes[0];
    expect(s).toMatchObject({ id: 's1', tool: 'highlighter', shape: true });
    s.pts.forEach((v, i) => expect(v).toBeCloseTo([1, 2, 0.5, 3, 4, 0.5][i], 2));
  });
});

describe('Geometrie', () => {
  it('genaues Radieren teilt den Strich', () => {
    const pts: number[] = [];
    for (let x = 0; x <= 100; x += 2) pts.push(x, 0, 0.5);
    const parts = eraseFromStroke(stroke(pts), 50, 0, 5)!;
    expect(parts).toHaveLength(2);
    expect(parts[0].id).toBe('s1');
    expect(parts[1].id).not.toBe('s1');
    expect(eraseFromStroke(stroke(pts), 50, 100, 5)).toBeNull();
  });
  it('trifft dicke Striche am sichtbaren Rand, nicht nur in der Mitte', () => {
    const line = [0, 0, 0.5, 100, 0, 0.5];
    expect(strokeHit(stroke(line, { tool: 'highlighter', width: 22 }), 50, 11, 1)).toBe(true);
    expect(strokeHit(stroke(line, { width: 1 }), 50, 11, 1)).toBe(false);
  });
  it('Lasso fängt Striche darin', () => {
    const poly = [0, 0, 50, 0, 50, 50, 0, 50];
    expect(strokeInLasso(stroke([10, 10, 0.5, 20, 20, 0.5]), poly)).toBe(true);
    expect(strokeInLasso(stroke([60, 60, 0.5, 70, 70, 0.5]), poly)).toBe(false);
  });
  it('SVG-Export enthält Papier und Strich', () => {
    const svg = pageToSvg({ ...newPage(), strokes: [stroke([10, 10, 0.5, 40, 30, 0.6, 80, 20, 0.7])] });
    expect(svg).toContain('<svg');
    expect(svg).toContain('fill="#000000"');
  });
});
