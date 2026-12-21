import { describe, expect, it } from 'vitest';
import { recognizeShape, straightLine } from './shapes';

/** Punkte entlang eines Linienzugs mit leichtem Zittern. */
function along(path: [number, number][], step = 3, jitter = 0.8): number[] {
  const out: number[] = [];
  let k = 0;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const [bx, by] = path[i];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      const s = Math.sin(k++ * 12.9898) * jitter;
      out.push(ax + (bx - ax) * t + s, ay + (by - ay) * t - s, 0.5);
    }
  }
  const [lx, ly] = path[path.length - 1];
  out.push(lx, ly, 0.5);
  return out;
}

describe('Formerkennung', () => {
  it('erkennt eine Linie', () => {
    expect(recognizeShape(along([[10, 10], [200, 40]]))?.kind).toBe('line');
  });
  it('lässt eine Kurve nicht zur Linie werden', () => {
    const arc: [number, number][] = Array.from({ length: 20 }, (_, i) => [i * 10, 60 * Math.sin((i / 19) * Math.PI)]);
    expect(recognizeShape(along(arc))).toBeNull();
  });
  it('erkennt ein Rechteck als exaktes Rechteck', () => {
    const r = recognizeShape(along([[10, 10], [150, 12], [152, 90], [8, 88], [11, 14]]));
    expect(r?.kind).toBe('rect');
    expect(r!.pts.length).toBe(15);
  });
  it('erkennt ein Dreieck', () => {
    expect(recognizeShape(along([[100, 10], [180, 120], [20, 118], [101, 12]]))?.kind).toBe('triangle');
  });
  it('erkennt Kreis und Ellipse', () => {
    const circ = Array.from({ length: 80 }, (_, i): [number, number] => [100 + 50 * Math.cos((i / 79) * 6.4), 100 + 50 * Math.sin((i / 79) * 6.4)]);
    expect(recognizeShape(along(circ, 1, 0.6))?.kind).toBe('ellipse');
    const ell = Array.from({ length: 80 }, (_, i): [number, number] => [100 + 90 * Math.cos((i / 79) * 6.3), 100 + 40 * Math.sin((i / 79) * 6.3)]);
    expect(recognizeShape(along(ell, 1, 0.6))?.kind).toBe('ellipse');
  });
  it('erkennt Gekritzel und Punkte nicht', () => {
    expect(recognizeShape([5, 5, 0.5])).toBeNull();
    const zig: [number, number][] = [[0, 0], [40, 80], [10, 20], [90, 60], [30, 5], [70, 90], [0, 50]];
    expect(recognizeShape(along(zig))).toBeNull();
  });
  it('straightLine nimmt Anfang und Ende', () => {
    const l = straightLine(along([[0, 0], [50, 30], [100, 0]]));
    expect(l?.pts.slice(0, 2)).toEqual([expect.closeTo(0, 0), expect.closeTo(0, 0)]);
    expect(straightLine([0, 0, 0.5, 3, 3, 0.5])).toBeNull();
  });
});
