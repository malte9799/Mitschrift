import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importPptx, resolvePart } from './pptx';
import { parseXml } from './xml';
import type { ImportContext } from './units';
import { richText, type ShapeElement, type TextElement } from '@/blocks/presentation/model';

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const rels = (items: [string, string, string][]) =>
  `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`).join('')}</Relationships>`;

function build() {
  const slide1 = `<p:sld ${NS}><p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/>
      <p:txBody><a:bodyPr/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="de" sz="4000" b="1"/><a:t>Hallo &amp; Willkommen</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="3" name="B"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="1524000"/><a:ext cx="10972800" cy="3810000"/></a:xfrm></p:spPr>
      <p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="2400" i="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>Erster Punkt</a:t></a:r></a:p><a:p><a:r><a:rPr sz="2400"/><a:t>Zweiter Punkt</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="4" name="R"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="6096000" y="3429000"/><a:ext cx="1219200" cy="685800"/></a:xfrm><a:prstGeom prst="ellipse"/><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln w="25400"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:prstDash val="dash"/></a:ln></p:spPr></p:sp>
    <p:pic><p:nvPicPr><p:cNvPr id="5" name="P" descr="Ein Bild"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1219200" cy="685800"/></a:xfrm></p:spPr></p:pic>
  </p:spTree></p:cSld></p:sld>`;
  const slide2 = `<p:sld ${NS} show="0"><p:cSld><p:spTree><p:grpSp><p:nvGrpSpPr/><p:grpSpPr><a:xfrm><a:off x="1219200" y="0"/><a:ext cx="2438400" cy="1371600"/><a:chOff x="0" y="0"/><a:chExt cx="4876800" cy="2743200"/></a:xfrm></p:grpSpPr>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="G"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="2438400" y="0"/><a:ext cx="2438400" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Gruppiert</a:t></a:r></a:p></p:txBody></p:sp>
  </p:grpSp></p:spTree></p:cSld></p:sld>`;
  const layout = `<p:sldLayout ${NS}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="t"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="274320"/><a:ext cx="10972800" cy="1143000"/></a:xfrm></p:spPr></p:sp></p:spTree></p:cSld></p:sldLayout>`;
  const master = `<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></p:bgPr></p:bg><p:spTree/></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2"/></p:sldMaster>`;
  const theme = `<a:theme ${NS}><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`;
  const notes = `<p:notes ${NS}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Sprechernotiz</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`;
  return zipSync({
    'ppt/presentation.xml': strToU8(`<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml']])),
    'ppt/slides/slide1.xml': strToU8(slide1),
    'ppt/slides/_rels/slide1.xml.rels': strToU8(rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'notesSlide', '../notesSlides/notesSlide1.xml'], ['rId9', 'image', '../media/image1.png']])),
    'ppt/slides/slide2.xml': strToU8(slide2),
    'ppt/slides/_rels/slide2.xml.rels': strToU8(rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']])),
    'ppt/slideLayouts/slideLayout1.xml': strToU8(layout),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': strToU8(rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])),
    'ppt/slideMasters/slideMaster1.xml': strToU8(master),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': strToU8(rels([['rId1', 'theme', '../theme/theme1.xml']])),
    'ppt/theme/theme1.xml': strToU8(theme),
    'ppt/notesSlides/notesSlide1.xml': strToU8(notes),
    'ppt/media/image1.png': new Uint8Array([137, 80, 78, 71]),
    'docProps/core.xml': strToU8(`<cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:title>Mein Vortrag</dc:title></cp:coreProperties>`),
  });
}

const stored: Blob[] = [];
const ctx: ImportContext = { storeImage: async (b) => `file:test${stored.push(b)}` };

describe('xml', () => {
  it('parst Attribute, Entitäten und CDATA', () => {
    const x = parseXml('<?xml version="1.0"?><a:r x="1 &amp; 2"><!-- c --><a:t>A&lt;B<![CDATA[<c>]]></a:t><a:e/></a:r>');
    expect(x.attrs.x).toBe('1 & 2');
    expect(x.children.map((c) => c.name)).toEqual(['a:t', 'a:e']);
    expect(x.children[0].nodes.join('')).toBe('A<B<c>');
  });
  it('löst Teilpfade auf', () => {
    expect(resolvePart('ppt/slides/slide1.xml', '../media/a.png')).toBe('ppt/media/a.png');
    expect(resolvePart('ppt/presentation.xml', 'slides/s.xml')).toBe('ppt/slides/s.xml');
  });
});

describe('importPptx', () => {
  it('liest Titel, Folien, Texte, Formen, Bilder, Notizen und versteckte Folien', async () => {
    const res = await importPptx(build(), ctx);
    expect(res.title).toBe('Mein Vortrag');
    expect(res.deck.aspect).toBe('16:9');
    expect(res.deck.theme).toBe('hell');
    expect(res.deck.slides).toHaveLength(2);

    const s1 = res.deck.slides[0].data;
    expect(s1.notes).toBe('Sprechernotiz');
    expect(s1.skip).toBe(false);
    expect(s1.background).toEqual({ kind: 'theme' });
    const [title, body, rect, pic] = s1.elements;

    const t = title as TextElement;
    expect(t.role).toBe('title');
    expect(richText(t.doc)).toBe('Hallo & Willkommen');
    expect(t.style.align).toBe('center');
    // Geometrie vom Layout geerbt: 609600 EMU von 12192000 → 96 von 1920.
    expect(t.x).toBe(96);
    expect(t.w).toBe(1728);
    // 40 pt bei 960 pt Breite → 80 Einheiten.
    expect(t.style.size).toBe(80);
    expect(JSON.stringify(t.doc)).toContain('"bold"');

    const b = body as TextElement;
    expect(b.role).toBe('body');
    expect((b.doc.content as { type: string }[])[0].type).toBe('bulletList');
    expect(richText(b.doc)).toBe('Erster Punkt\nZweiter Punkt');
    expect(b.style.color).toBe('#FF0000');
    expect(JSON.stringify(b.doc)).toContain('"italic"');

    const r = rect as ShapeElement;
    expect(r.shape).toBe('ellipse');
    expect(r.fill).toBe('#4472C4');
    expect(r.stroke).toMatchObject({ color: '#000000', dash: 'dashed' });
    expect(r.x).toBe(960);

    expect(pic).toMatchObject({ type: 'image', src: 'file:test1', alt: 'Ein Bild', w: 192, h: 108 });

    const s2 = res.deck.slides[1].data;
    expect(s2.skip).toBe(true);
    const g = s2.elements[0] as TextElement;
    expect(richText(g.doc)).toBe('Gruppiert');
    // Gruppe: off 1219200 + 2438400 * 0.5 = 2438400 EMU → 384.
    expect(g.x).toBe(384);
    expect(g.w).toBe(192);
  });

  it('meldet kaputte Dateien verständlich', async () => {
    await expect(importPptx(new Uint8Array([1, 2, 3]), ctx)).rejects.toThrow(/lässt sich nicht öffnen/);
    await expect(importPptx(zipSync({ 'x.txt': strToU8('a') }), ctx)).rejects.toThrow(/PowerPoint/);
  });
});
