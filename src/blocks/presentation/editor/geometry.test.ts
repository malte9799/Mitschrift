import { describe, expect, it } from 'vitest';
import { lineGeo } from '@/import/presentation/lines';
import { rotatedBounds, scaleInto } from './geometry';

describe('Linien aus PowerPoint und OpenDocument', () => {
  it('macht aus zwei Punkten Länge und Winkel', () => {
    expect(lineGeo(0, 0, 100, 0)).toMatchObject({ x: 0, y: 0, w: 100, rotation: 0 });
    expect(lineGeo(50, 0, 50, 100)).toMatchObject({ x: 0, y: 50, w: 100, rotation: 90 });
    expect(lineGeo(100, 100, 0, 0).rotation).toBe(225);
  });
});

describe('Gruppe skalieren', () => {
  it('hält um 90° gedrehte Elemente im neuen Rahmen', () => {
    const el = { x: 0, y: 50, w: 200, h: 100, rotation: 90 };
    const from = rotatedBounds(el);
    const to = { x: 0, y: 0, w: from.w * 2, h: from.h };
    const b = rotatedBounds(scaleInto([el], from, to)[0]);
    expect(b.x).toBeCloseTo(to.x);
    expect(b.y).toBeCloseTo(to.y);
    expect(b.w).toBeCloseTo(to.w);
    expect(b.h).toBeCloseTo(to.h);
  });
});
