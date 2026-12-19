import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { parseInkml } from './inkml';

const xml = `<?xml version="1.0"?>
<ink xmlns="http://www.w3.org/2003/InkML">
<definitions>
<traceFormat><channel name="X" type="decimal"/><channel name="Y" type="decimal"/><channel name="F" type="decimal"/></traceFormat>
<brush xml:id="b1"><brushProperty name="color" value="#ff0000"/><brushProperty name="width" value="2"/></brush>
</definitions>
<trace brushRef="#b1">0 0 10, 100 200 20, 200 400 40</trace>
<trace>1 1 5, 2'2'1</trace>
</ink>`;

describe('parseInkml', () => {
  it('liest Spuren, Pinsel und Druck', () => {
    const r = parseInkml(strToU8(xml), 'Skizze.inkml');
    expect(r.title).toBe('Skizze');
    expect(r.doc.pages).toHaveLength(1);
    const [s] = r.doc.pages[0].strokes;
    expect(r.doc.pages[0].strokes).toHaveLength(1);
    expect(s.color).toBe('#ff0000');
    expect(s.pts[2]).toBe(0.25);
    expect(s.pts[8]).toBe(1);
    expect(r.skipped.traces).toBe(1);
    for (let i = 0; i < s.pts.length; i += 3) {
      expect(s.pts[i]).toBeGreaterThanOrEqual(0);
      expect(s.pts[i + 1]).toBeLessThanOrEqual(842);
    }
  });
  it('überspringt Bewegungen mit abgehobenem Stift', () => {
    const r = parseInkml(strToU8('<ink><trace>0 0, 10 10</trace><trace type="penUp">10 10, 90 90</trace></ink>'));
    expect(r.doc.pages[0].strokes).toHaveLength(1);
  });
  it('lehnt fremde Dateien ab', () => {
    expect(() => parseInkml(strToU8('<x/>'))).toThrow();
  });
});
