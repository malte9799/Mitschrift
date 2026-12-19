import { describe, expect, it, vi } from 'vitest';
vi.mock('@/storage', () => ({ storage: {} }));

import { inkAnnotationStrokes, isInkAnnotation, pdfColor, pdfPageAttrs, pdfWidth, renderScale } from './pdf';

describe('PDF-Import (reine Teile)', () => {
  it('wandelt Farben um', () => {
    expect(pdfColor([255, 0, 128])).toBe('#ff0080');
    expect(pdfColor(new Uint8ClampedArray([0, 0, 0]))).toBe('#000000');
    expect(pdfColor(null)).toBe('#1f2328');
    expect(pdfColor([1, 2])).toBe('#1f2328');
  });
  it('liest die Strichbreite', () => {
    expect(pdfWidth({ borderStyle: { width: 3 } })).toBe(3);
    expect(pdfWidth({ borderStyle: { width: 0 } })).toBe(1.5);
    expect(pdfWidth({})).toBe(1.5);
  });
  it('erkennt Ink-Anmerkungen', () => {
    expect(isInkAnnotation({ annotationType: 15 })).toBe(true);
    expect(isInkAnnotation({ subtype: 'Ink' })).toBe(true);
    expect(isInkAnnotation({ subtype: 'Highlight' })).toBe(false);
  });
  it('wandelt Ink-Listen in Striche', () => {
    const flip = (x: number, y: number) => [x, 800 - y];
    const s = inkAnnotationStrokes({ color: [255, 0, 0], borderStyle: { width: 2 }, inkLists: [[{ x: 10, y: 100 }, { x: 20, y: 110 }], [{ x: 1, y: 1 }]] }, flip);
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ tool: 'ball', color: '#ff0000', width: 2, pts: [10, 700, 0.5, 20, 690, 0.5] });
    // So liefert es pdf.js 6: flache Float32Arrays.
    expect(inkAnnotationStrokes({ inkLists: [new Float32Array([10, 100, 20, 110])] }, flip)[0].pts).toEqual([10, 700, 0.5, 20, 690, 0.5]);
    expect(inkAnnotationStrokes({ inkLists: [[{ x: NaN, y: 1 }]] }, flip)).toHaveLength(0);
  });
  it('baut Seitenattribute', () => {
    expect(pdfPageAttrs(612, 792, 'file:a')).toMatchObject({ size: 'custom', orientation: 'portrait', w: 612, h: 792, bg: 'file:a', template: 'blank' });
    expect(pdfPageAttrs(960, 540, 'file:b').orientation).toBe('landscape');
  });
  it('begrenzt den Render-Maßstab', () => {
    expect(renderScale(595, 842)).toBeCloseTo(2000 / 842);
    const huge = renderScale(5000, 5000);
    expect(5000 * huge * 5000 * huge).toBeLessThanOrEqual(6_000_001);
  });
});
