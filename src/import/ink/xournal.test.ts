import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import { parseXournal } from './xournal';

const xml = `<?xml version="1.0" standalone="no"?>
<xournal creator="Xournal++ 1.2" fileversion="4">
<page width="595.27" height="841.89">
<background type="solid" color="#ffffffff" style="lined"/>
<layer>
<stroke tool="pen" color="#3333ccff" width="2.0 1.0 2.0">10 10 20 20 30 30</stroke>
<stroke tool="highlighter" color="#ffff0050" width="12">0 0 100 0</stroke>
<stroke tool="eraser" color="#000000ff" width="5">0 0 1 1</stroke>
<text font="Sans" size="12" x="0" y="0" color="#000000ff">Hallo</text>
<image left="0" top="0" right="10" bottom="10">AAAA</image>
</layer>
</page>
<page width="800" height="600"><background type="pdf" pageno="1"/><layer/></page>
</xournal>`;

describe('parseXournal', () => {
  it('liest gzip-Xournal++', () => {
    const r = parseXournal(gzipSync(strToU8(xml)), 'Mathe.xopp');
    expect(r.title).toBe('Mathe');
    expect(r.doc.pages).toHaveLength(2);
    const [p1, p2] = r.doc.pages;
    expect(p1.template).toBe('ruled');
    expect(p1.size).toBe('a4');
    expect(p1.strokes).toHaveLength(2);
    expect(p1.strokes[0].color).toBe('#3333cc');
    expect(p1.strokes[0].pts[2]).toBe(1); // 2.0 / 2.0
    expect(p1.strokes[1].tool).toBe('highlighter');
    expect(p2.orientation).toBe('landscape');
    expect(r.skipped).toEqual({ images: 1, texts: 1, backgrounds: 1, traces: 0 });
  });
  it('liest ungepackten XML und benannte Farben', () => {
    const r = parseXournal(strToU8('<xournal><page width="100" height="100"><background type="solid" color="white" style="graph"/><layer><stroke tool="pen" color="red" width="1">1 1 2 2</stroke></layer></page></xournal>'));
    expect(r.doc.pages[0].template).toBe('grid');
    expect(r.doc.pages[0].strokes[0].color).toBe('#ff0000');
    expect(r.doc.pages[0].strokes[0].pts[2]).toBe(0.5);
  });
  it('lehnt fremde Dateien ab', () => {
    expect(() => parseXournal(strToU8('<html/>'))).toThrow();
  });
});
