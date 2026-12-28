import { describe, expect, it } from 'vitest';
import { placeBeside } from './placeBeside';

const table = { left: 360, top: 470, right: 1030, bottom: 660 };
const covers = (p: { left: number; top: number }, w: number, h: number) =>
  p.left < table.right && p.left + w > table.left && p.top < table.bottom && p.top + h > table.top;

describe('placeBeside', () => {
  it('Zeilen-Griff links: Menü links neben der Tabelle', () => {
    const p = placeBeside({ x: 360, y: 540, avoid: table }, 240, 340, 1400, 900);
    expect(p.left + 240).toBeLessThanOrEqual(table.left);
  });
  it('Spalten-Griff oben: Menü darüber, ohne die Tabelle zu verdecken', () => {
    const p = placeBeside({ x: 700, y: 470, avoid: table }, 240, 340, 1400, 900);
    expect(covers(p, 240, 340)).toBe(false);
    expect(Math.abs(p.left - 700)).toBeLessThan(60);
  });
  it('kein Platz außen: bleibt im Fenster', () => {
    const p = placeBeside({ x: 200, y: 300, avoid: { left: 8, top: 8, right: 392, bottom: 592 } }, 240, 340, 400, 600);
    expect(p.left).toBeGreaterThanOrEqual(8);
    expect(p.top + 340).toBeLessThanOrEqual(592);
  });
});
