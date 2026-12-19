import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importOdp } from './odp';
import { imageSize, importKeynote } from './keynote';
import type { ImportContext } from './units';
import { richText, type ShapeElement, type TextElement } from '@/blocks/presentation/model';

const ctx: ImportContext = { storeImage: async () => 'file:x' };
const NS = 'xmlns:office="o" xmlns:draw="d" xmlns:text="t" xmlns:svg="s" xmlns:fo="f" xmlns:style="st" xmlns:presentation="p" xmlns:xlink="x" xmlns:dc="dc"';

function build() {
  const content = `<office:document-content ${NS}><office:automatic-styles>
    <style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="32pt" fo:font-weight="bold"/></style:style>
    <style:style style:name="gr1" style:family="graphic"><style:graphic-properties draw:fill="solid" draw:fill-color="#ff0000" draw:stroke="none"/></style:style>
    <style:style style:name="dp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#101010"/></style:style>
    </office:automatic-styles><office:body><office:presentation>
    <draw:page draw:name="a" draw:style-name="dp1">
      <draw:frame presentation:class="title" svg:x="2cm" svg:y="1cm" svg:width="24cm" svg:height="3cm"><draw:text-box><text:p text:style-name="P1">Titel <text:span>eins</text:span></text:p></draw:text-box></draw:frame>
      <draw:frame presentation:class="outline" svg:x="2cm" svg:y="5cm" svg:width="24cm" svg:height="8cm"><draw:text-box><text:list><text:list-item><text:p>Punkt A</text:p></text:list-item><text:list-item><text:p>Punkt B</text:p></text:list-item></text:list></draw:text-box></draw:frame>
      <draw:custom-shape draw:style-name="gr1" svg:x="14cm" svg:y="7.875cm" svg:width="7cm" svg:height="3.9375cm"><draw:enhanced-geometry draw:type="ellipse"/></draw:custom-shape>
      <presentation:notes><draw:frame presentation:class="notes"><draw:text-box><text:p>Notiz</text:p></draw:text-box></draw:frame></presentation:notes>
    </draw:page>
    <draw:page draw:name="b"/>
    </office:presentation></office:body></office:document-content>`;
  const styles = `<office:document-styles ${NS}><office:automatic-styles><style:page-layout><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout></office:automatic-styles></office:document-styles>`;
  return zipSync({ 'content.xml': strToU8(content), 'styles.xml': strToU8(styles), 'meta.xml': strToU8(`<office:document-meta ${NS}><office:meta><dc:title>ODP-Titel</dc:title></office:meta></office:document-meta>`) });
}

describe('importOdp', () => {
  it('liest Folien, Rollen, Listen, Formen, Hintergrund und Notizen', async () => {
    const res = await importOdp(build(), ctx);
    expect(res.title).toBe('ODP-Titel');
    expect(res.deck.aspect).toBe('16:9');
    expect(res.deck.theme).toBe('dunkel');
    expect(res.deck.slides).toHaveLength(2);
    const d = res.deck.slides[0].data;
    expect(d.notes).toBe('Notiz');
    expect(d.background).toEqual({ kind: 'color', color: '#101010' });
    const [title, body, shape] = d.elements;
    const t = title as TextElement;
    expect(t.role).toBe('title');
    expect(richText(t.doc)).toBe('Titel eins');
    expect(t.x).toBe(Math.round((2 / 28) * 1920));
    expect(t.style.align).toBe('center');
    expect(JSON.stringify(t.doc)).toContain('bold');
    // 32 pt = 1.129 cm von 15.75 cm Höhe → ≈ 77 Einheiten.
    expect(t.style.size).toBe(77);
    const b = body as TextElement;
    expect((b.doc.content as { type: string }[])[0].type).toBe('bulletList');
    expect(richText(b.doc)).toBe('Punkt A\nPunkt B');
    const s = shape as ShapeElement;
    expect(s).toMatchObject({ shape: 'ellipse', fill: '#FF0000' });
    expect(s.stroke.color).toBe('none');
  });

  it('weist Dateien ohne content.xml ab', async () => {
    await expect(importOdp(zipSync({ 'a.txt': strToU8('x') }), ctx)).rejects.toThrow(/OpenDocument/);
  });
});

describe('importKeynote', () => {
  it('nimmt das Vorschaubild als einzige Folie', async () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47], 0);
    png[18] = 0x07; // 0x0780 = 1920
    png[17] = 0;
    png[16] = 0;
    png[19] = 0x80;
    png[22] = 0x04;
    png[23] = 0x38; // 1080
    expect(imageSize(png)).toEqual({ w: 1920, h: 1080 });
    const res = await importKeynote(zipSync({ 'preview.png': png, 'Index/Document.iwa': new Uint8Array(4) }), ctx);
    expect(res.deck.slides).toHaveLength(1);
    expect(res.warnings[0]).toMatch(/PowerPoint/);
  });
  it('liefert ohne Vorschaubild keine Folien', async () => {
    const res = await importKeynote(zipSync({ 'Index/Document.iwa': new Uint8Array(4) }), ctx);
    expect(res.deck.slides).toHaveLength(0);
  });
});
