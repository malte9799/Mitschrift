/**
 * PowerPoint (.pptx, .ppsx, .potx) → Mitschrift-Präsentation.
 * Deckt auch Google Folien ab (Datei › Herunterladen › Microsoft PowerPoint).
 */
import { lineGeo } from './lines';
import { strFromU8, unzipSync } from 'fflate';
import {
  type Aspect,
  type Background,
  type Deck,
  type RichDoc,
  type ShapeKind,
  type SlideElement,
  type Slide,
  type SlideData,
  type TextElement,
  type TextRole,
  type TextStyle,
  type Transition,
  SLIDE_H,
  THEMES,
  defaultTextStyle,
  newId,
  richText,
  slideWidth,
} from '@/blocks/presentation/model';
import { type XEl, descendants, kid, kids, parseXml, path, textOf } from './xml';
import { type ImportContext, type ImportResult, PresentationImportError, EMU_PER_PT, adjustLum, aspectFor, hexToRgb, luminance, mimeOf, rgbToHex } from './units';

type Files = Record<string, Uint8Array>;
type Node = Record<string, unknown>;
interface Affine {
  ax: number;
  bx: number;
  ay: number;
  by: number;
}

const dir = (p: string) => p.slice(0, p.lastIndexOf('/') + 1);

/** Löst ein Beziehungsziel relativ zum Teil auf (`../media/a.png` → `ppt/media/a.png`). */
export function resolvePart(part: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const out = dir(part).split('/').filter(Boolean);
  for (const seg of target.split('/')) {
    if (seg === '..') out.pop();
    else if (seg && seg !== '.') out.push(seg);
  }
  return out.join('/');
}

const PRST_COLORS: Record<string, string> = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080' };
const SYS_COLORS: Record<string, string> = { windowText: '000000', window: 'FFFFFF' };

const SHAPE_MAP: Record<string, ShapeKind> = {
  rect: 'rect',
  roundRect: 'roundRect',
  round1Rect: 'roundRect',
  round2SameRect: 'roundRect',
  snipRoundRect: 'roundRect',
  ellipse: 'ellipse',
  triangle: 'triangle',
  rtTriangle: 'triangle',
  diamond: 'diamond',
  rightArrow: 'arrow',
  line: 'line',
  straightConnector1: 'line',
  star4: 'star',
  star5: 'star',
  star6: 'star',
  star8: 'star',
  star10: 'star',
  star12: 'star',
  star16: 'star',
  star24: 'star',
  star32: 'star',
  wedgeRoundRectCallout: 'bubble',
  wedgeRectCallout: 'bubble',
  wedgeEllipseCallout: 'bubble',
  cloudCallout: 'bubble',
};

class Importer {
  warnings = new Set<string>();
  private mediaCache = new Map<string, Promise<string | null>>();
  private relsCache = new Map<string, Record<string, { type: string; target: string }>>();
  private xmlCache = new Map<string, XEl | undefined>();
  private scheme: Record<string, string> = {};
  private clrMap: Record<string, string> = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
  private sx = 1;
  private sy = 1;
  private cx = 12192000;
  private cy = 6858000;
  private master: XEl | undefined;

  constructor(
    private f: Files,
    private ctx: ImportContext,
  ) {}

  private xml(p: string): XEl | undefined {
    if (!this.xmlCache.has(p)) {
      const raw = this.f[p];
      this.xmlCache.set(p, raw ? parseXml(strFromU8(raw)) : undefined);
    }
    return this.xmlCache.get(p);
  }

  private rels(part: string) {
    let r = this.relsCache.get(part);
    if (!r) {
      r = {};
      const x = this.xml(`${dir(part)}_rels/${part.slice(part.lastIndexOf('/') + 1)}.rels`);
      for (const rel of kids(x, 'Relationship')) {
        const mode = rel.attrs.TargetMode === 'External';
        r[rel.attrs.Id] = { type: rel.attrs.Type ?? '', target: mode ? rel.attrs.Target : resolvePart(part, rel.attrs.Target ?? '') };
      }
      this.relsCache.set(part, r);
    }
    return r;
  }

  private relOfType(part: string, suffix: string): string | undefined {
    return Object.values(this.rels(part)).find((r) => r.type.endsWith(suffix))?.target;
  }

  /* ----------------------------------------------------------- Farben */

  private loadTheme(masterPart: string | undefined) {
    const themePart = (masterPart && this.relOfType(masterPart, '/theme')) || 'ppt/theme/theme1.xml';
    const cs = path(this.xml(themePart), 'a:themeElements/a:clrScheme');
    for (const c of cs?.children ?? []) {
      const v = c.children[0];
      const hex = v?.attrs.val && v.name === 'a:srgbClr' ? v.attrs.val : (v?.attrs.lastClr ?? SYS_COLORS[v?.attrs.val ?? ''] ?? undefined);
      if (hex) this.scheme[c.name.replace('a:', '')] = hex;
    }
    const cm = kid(this.master, 'p:clrMap');
    if (cm) for (const [k, v] of Object.entries(cm.attrs)) this.clrMap[k] = v;
  }

  /** Farbe aus einem Element, das ein Farbkind enthält (solidFill, fillRef, a:gs …). */
  private color(parent: XEl | undefined): string | undefined {
    const c = parent?.children.find((n) => ['a:srgbClr', 'a:schemeClr', 'a:sysClr', 'a:prstClr'].includes(n.name));
    if (!c) return undefined;
    let hex: string | undefined;
    if (c.name === 'a:srgbClr') hex = c.attrs.val;
    else if (c.name === 'a:prstClr') hex = PRST_COLORS[c.attrs.val ?? ''];
    else if (c.name === 'a:sysClr') hex = c.attrs.lastClr ?? SYS_COLORS[c.attrs.val ?? ''];
    else {
      const key = c.attrs.val ?? '';
      if (key === 'phClr') return undefined;
      hex = this.scheme[this.clrMap[key] ?? key];
    }
    if (!hex || !/^[0-9a-fA-F]{6}$/.test(hex)) return undefined;
    let out = `#${hex.toUpperCase()}`;
    const val = (n: string) => {
      const m = kid(c, n)?.attrs.val;
      return m === undefined ? undefined : parseInt(m, 10) / 100000;
    };
    const mod = val('a:lumMod');
    const off = val('a:lumOff');
    if (mod !== undefined || off !== undefined) out = adjustLum(out, mod ?? 1, off ?? 0);
    const tint = val('a:tint');
    if (tint !== undefined) {
      const [r, g, b] = hexToRgb(out);
      out = rgbToHex(r * tint + 255 * (1 - tint), g * tint + 255 * (1 - tint), b * tint + 255 * (1 - tint));
    }
    const shade = val('a:shade');
    if (shade !== undefined) {
      const [r, g, b] = hexToRgb(out);
      out = rgbToHex(r * shade, g * shade, b * shade);
    }
    return out;
  }

  /** Füllung eines `p:spPr`: Farbe, 'none' oder undefined (nicht angegeben). */
  private fill(spPr: XEl | undefined, style: XEl | undefined): string | undefined {
    if (kid(spPr, 'a:noFill')) return 'none';
    const solid = kid(spPr, 'a:solidFill');
    if (solid) return this.color(solid);
    const grad = kid(spPr, 'a:gradFill');
    if (grad) return this.color(path(grad, 'a:gsLst/a:gs'));
    const patt = kid(spPr, 'a:pattFill');
    if (patt) return this.color(kid(patt, 'a:fgClr'));
    if (spPr && kid(spPr, 'a:blipFill')) return undefined;
    const ref = kid(style, 'a:fillRef');
    if (ref && ref.attrs.idx !== '0') return this.color(ref);
    return undefined;
  }

  private stroke(spPr: XEl | undefined, style: XEl | undefined) {
    const ln = kid(spPr, 'a:ln');
    const ref = kid(style, 'a:lnRef');
    let color: string | undefined;
    if (kid(ln, 'a:noFill')) color = 'none';
    else color = this.color(kid(ln, 'a:solidFill')) ?? (ref && ref.attrs.idx !== '0' ? this.color(ref) : undefined);
    const wEmu = ln?.attrs.w ? parseInt(ln.attrs.w, 10) : ref && ref.attrs.idx !== '0' ? 12700 : 0;
    const dashVal = kid(ln, 'a:prstDash')?.attrs.val ?? 'solid';
    const dash = dashVal === 'solid' ? 'solid' : /^(sysDot|dot|lgDot)/.test(dashVal) ? 'dotted' : 'dashed';
    return { color, width: color && color !== 'none' ? Math.max(1, Math.round(wEmu * this.sx)) : 0, dash: dash as 'solid' | 'dashed' | 'dotted' };
  }

  /* ------------------------------------------------------- Hintergrund */

  private async background(cSld: XEl | undefined, part: string): Promise<Background | undefined> {
    const bg = kid(cSld, 'p:bg');
    if (!bg) return undefined;
    const pr = kid(bg, 'p:bgPr');
    if (pr) {
      const solid = kid(pr, 'a:solidFill');
      if (solid) {
        const c = this.color(solid);
        return c ? { kind: 'color', color: c } : undefined;
      }
      const grad = kid(pr, 'a:gradFill');
      if (grad) {
        const gs = kids(kid(grad, 'a:gsLst'), 'a:gs');
        const from = this.color(gs[0]);
        const to = this.color(gs[gs.length - 1]);
        const ang = parseInt(kid(grad, 'a:lin')?.attrs.ang ?? '5400000', 10) / 60000;
        if (from && to) return { kind: 'gradient', from, to, angle: Math.round(ang) };
      }
      const blip = path(pr, 'a:blipFill/a:blip');
      if (blip?.attrs['r:embed']) {
        const src = await this.media(this.rels(part)[blip.attrs['r:embed']]?.target);
        if (src) return { kind: 'image', src, dim: 0 };
      }
      return undefined;
    }
    const c = this.color(kid(bg, 'p:bgRef'));
    return c ? { kind: 'color', color: c } : undefined;
  }

  private async media(target: string | undefined): Promise<string | null> {
    if (!target || !this.f[target]) return null;
    const mime = mimeOf(target);
    if (!mime) {
      this.warnings.add('Bilder in einem nicht unterstützten Format (z. B. EMF, WMF, TIFF) wurden ausgelassen.');
      return null;
    }
    let p = this.mediaCache.get(target);
    if (!p) {
      p = this.ctx.storeImage(new Blob([this.f[target] as BlobPart], { type: mime })).catch(() => null);
      this.mediaCache.set(target, p);
    }
    return p;
  }

  /* -------------------------------------------------------- Platzhalter */

  private phType(ph: XEl): string {
    const t = ph.attrs.type;
    if (t === 'ctrTitle') return 'title';
    return t ?? 'body';
  }

  private findPh(root: XEl | undefined, ph: XEl): XEl | undefined {
    const shapes = kids(path(root, 'p:cSld/p:spTree'), 'p:sp');
    const withPh = shapes.map((sp) => ({ sp, ph: path(sp, 'p:nvSpPr/p:nvPr/p:ph') })).filter((s) => s.ph);
    const idx = ph.attrs.idx;
    const type = this.phType(ph);
    const byIdx = idx !== undefined ? withPh.find((s) => s.ph!.attrs.idx === idx) : undefined;
    const match = byIdx ?? withPh.find((s) => this.phType(s.ph!) === type) ?? (type === 'subTitle' ? withPh.find((s) => this.phType(s.ph!) === 'body') : undefined);
    return match?.sp;
  }

  private defaultSizePt(role: TextRole, chain: (XEl | undefined)[]): number {
    for (const sp of chain) {
      const sz = path(sp, 'p:txBody/a:lstStyle/a:lvl1pPr/a:defRPr')?.attrs.sz;
      if (sz) return parseInt(sz, 10) / 100;
    }
    const styles = kid(this.master, 'p:txStyles');
    const st = kid(styles, role === 'title' ? 'p:titleStyle' : role === 'free' ? 'p:otherStyle' : 'p:bodyStyle');
    const sz = path(st, 'a:lvl1pPr/a:defRPr')?.attrs.sz;
    if (sz) return parseInt(sz, 10) / 100;
    return role === 'title' ? 44 : role === 'subtitle' ? 28 : role === 'body' ? 24 : 18;
  }

  /* --------------------------------------------------------------- Text */

  private buildText(txBody: XEl | undefined, role: TextRole, chain: (XEl | undefined)[], placeholder: boolean) {
    const blocks: Node[] = [];
    let list: { type: string; items: Node[] } | null = null;
    let firstSz: number | undefined;
    let firstColor: string | undefined;
    let firstAlign: TextStyle['align'] | undefined;
    const flush = () => {
      if (list) {
        blocks.push({ type: list.type, content: list.items });
        list = null;
      }
    };
    const paras = kids(txBody, 'a:p');
    for (const p of paras) {
      const pPr = kid(p, 'a:pPr');
      const algn = pPr?.attrs.algn;
      const align = algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : algn === 'l' ? 'left' : undefined;
      if (align && !firstAlign) firstAlign = align;
      const marked = kid(pPr, 'a:buChar') || kid(pPr, 'a:buAutoNum');
      const ordered = !!kid(pPr, 'a:buAutoNum');
      const bullet = !kid(pPr, 'a:buNone') && (!!marked || (placeholder && role === 'body'));
      const inline: Node[] = [];
      const pushRun = (rPr: XEl | undefined, text: string) => {
        if (!text) return;
        const marks: Node[] = [];
        if (rPr?.attrs.b === '1') marks.push({ type: 'bold' });
        if (rPr?.attrs.i === '1') marks.push({ type: 'italic' });
        if (rPr?.attrs.u && rPr.attrs.u !== 'none') marks.push({ type: 'underline' });
        if (rPr?.attrs.strike && rPr.attrs.strike !== 'noStrike') marks.push({ type: 'strike' });
        const color = this.color(kid(rPr, 'a:solidFill'));
        if (rPr?.attrs.sz && firstSz === undefined && text.trim()) firstSz = parseInt(rPr.attrs.sz, 10) / 100;
        if (color && firstColor === undefined && text.trim()) firstColor = color;
        if (color && color !== firstColor) marks.push({ type: 'textStyle', attrs: { color } });
        inline.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text });
      };
      for (const n of p.children) {
        if (n.name === 'a:r') pushRun(kid(n, 'a:rPr'), textOf(kid(n, 'a:t')));
        else if (n.name === 'a:fld') pushRun(kid(n, 'a:rPr'), textOf(kid(n, 'a:t')));
        else if (n.name === 'a:br') inline.push({ type: 'hardBreak' });
      }
      const para: Node = inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' };
      if (bullet && inline.length) {
        const t = ordered ? 'orderedList' : 'bulletList';
        if (!list || list.type !== t) {
          flush();
          list = { type: t, items: [] };
        }
        list.items.push({ type: 'listItem', content: [para] });
      } else {
        flush();
        blocks.push(para);
      }
    }
    flush();
    // Leere Absätze am Ende entfernen.
    while (blocks.length > 1 && blocks[blocks.length - 1].type === 'paragraph' && !blocks[blocks.length - 1].content) blocks.pop();
    const doc: RichDoc = { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
    const bodyPr = kid(txBody, 'a:bodyPr');
    const anchor = bodyPr?.attrs.anchor ?? chain.map((c) => path(c, 'p:txBody/a:bodyPr')?.attrs.anchor).find(Boolean);
    const valign: TextStyle['valign'] = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : anchor === 't' ? 'top' : role === 'title' ? 'middle' : 'top';
    const fontScale = parseInt(kid(bodyPr, 'a:normAutofit')?.attrs.fontScale ?? '100000', 10) / 100000;
    const pt = (firstSz ?? this.defaultSizePt(role, chain)) * fontScale;
    const style = defaultTextStyle(role, {
      size: Math.max(8, Math.round(pt * EMU_PER_PT * this.sy)),
      align: firstAlign ?? 'left',
      valign,
      color: firstColor ?? 'theme:text',
      autoFit: placeholder,
    });
    return { doc, style, hasText: !!richText(doc).trim() };
  }

  /* ------------------------------------------------------------ Formen */

  private rect(xfrm: XEl | undefined, m: Affine) {
    const off = kid(xfrm, 'a:off');
    const ext = kid(xfrm, 'a:ext');
    if (!off || !ext) return null;
    const x = parseFloat(off.attrs.x ?? '0');
    const y = parseFloat(off.attrs.y ?? '0');
    return {
      x: Math.round(m.ax * x + m.bx),
      y: Math.round(m.ay * y + m.by),
      w: Math.max(0, Math.round(m.ax * parseFloat(ext.attrs.cx ?? '0'))),
      h: Math.max(0, Math.round(m.ay * parseFloat(ext.attrs.cy ?? '0'))),
      rotation: Math.round((parseFloat(xfrm?.attrs.rot ?? '0') / 60000) * 10) / 10,
    };
  }

  /** Linie mit Richtung: `flipH`/`flipV` sagen, welche Diagonale des Rahmens gemeint ist. */
  private lineRect(xfrm: XEl | undefined, r: { x: number; y: number; w: number; h: number; rotation: number }) {
    const flipped = (v: string | undefined) => v === '1' || v === 'true';
    const fh = flipped(xfrm?.attrs.flipH);
    const fv = flipped(xfrm?.attrs.flipV);
    return lineGeo(fh ? r.x + r.w : r.x, fv ? r.y + r.h : r.y, fh ? r.x : r.x + r.w, fv ? r.y : r.y + r.h, r.rotation);
  }

  private base(r: { x: number; y: number; w: number; h: number; rotation: number }) {
    return { id: newId(), ...r, opacity: 1 };
  }

  private async collect(parent: XEl, m: Affine, inherit: { layout?: XEl; master?: XEl }, part: string): Promise<SlideElement[]> {
    const out: SlideElement[] = [];
    for (const n of parent.children) {
      if (n.name === 'p:sp') out.push(...this.shape(n, m, inherit));
      else if (n.name === 'p:cxnSp') out.push(...this.connector(n, m));
      else if (n.name === 'p:pic') out.push(...(await this.picture(n, m, inherit, part)));
      else if (n.name === 'p:grpSp') {
        const xf = path(n, 'p:grpSpPr/a:xfrm');
        const off = kid(xf, 'a:off');
        const ext = kid(xf, 'a:ext');
        const choff = kid(xf, 'a:chOff');
        const chext = kid(xf, 'a:chExt');
        let gm = m;
        if (off && ext && choff && chext) {
          const kx = parseFloat(chext.attrs.cx) ? parseFloat(ext.attrs.cx) / parseFloat(chext.attrs.cx) : 1;
          const ky = parseFloat(chext.attrs.cy) ? parseFloat(ext.attrs.cy) / parseFloat(chext.attrs.cy) : 1;
          gm = {
            ax: m.ax * kx,
            bx: m.ax * (parseFloat(off.attrs.x) - kx * parseFloat(choff.attrs.x)) + m.bx,
            ay: m.ay * ky,
            by: m.ay * (parseFloat(off.attrs.y) - ky * parseFloat(choff.attrs.y)) + m.by,
          };
        }
        out.push(...(await this.collect(n, gm, inherit, part)));
      } else if (n.name === 'p:graphicFrame') out.push(...(await this.frame(n, m, part)));
      else if (n.name === 'mc:AlternateContent') {
        const choice = kid(n, 'mc:Choice') ?? kid(n, 'mc:Fallback');
        if (choice) out.push(...(await this.collect(choice, m, inherit, part)));
      }
    }
    return out;
  }

  private shape(sp: XEl, m: Affine, inherit: { layout?: XEl; master?: XEl }): SlideElement[] {
    const ph = path(sp, 'p:nvSpPr/p:nvPr/p:ph');
    const phType = ph ? this.phType(ph) : undefined;
    if (phType && ['dt', 'ftr', 'sldNum', 'hdr'].includes(phType)) return [];
    const layoutSp = ph ? this.findPh(inherit.layout, ph) : undefined;
    const masterSp = ph ? this.findPh(inherit.master, ph) : undefined;
    const chain = [sp, layoutSp, masterSp];
    const spPr = kid(sp, 'p:spPr');
    const style = kid(sp, 'p:style');
    const r = this.rect(kid(spPr, 'a:xfrm'), m) ?? (ph ? this.rect(path(layoutSp, 'p:spPr/a:xfrm'), m) ?? this.rect(path(masterSp, 'p:spPr/a:xfrm'), m) : null);
    if (!r) return [];
    const role: TextRole = !ph ? 'free' : phType === 'title' ? 'title' : phType === 'subTitle' ? 'subtitle' : phType === 'pic' ? 'free' : 'body';
    const txBody = kid(sp, 'p:txBody');
    const text = this.buildText(txBody, role, chain, !!ph);
    const fill = this.fill(spPr, style);
    const stroke = this.stroke(spPr, style);
    const prst = path(spPr, 'a:prstGeom')?.attrs.prst ?? (kid(spPr, 'a:custGeom') ? 'custom' : 'rect');
    const visibleLine = stroke.color && stroke.color !== 'none';
    const visibleFill = !!fill && fill !== 'none';
    const txBox = path(sp, 'p:nvSpPr/p:cNvSpPr')?.attrs.txBox === '1';
    if (ph && phType === 'pic' && !text.hasText) return [];
    if (ph || txBox || (!visibleFill && !visibleLine && (prst === 'rect' || prst === 'custom'))) {
      if (!text.hasText && !visibleFill) return [];
      const el: TextElement = { ...this.base(r), type: 'text', role, doc: text.doc, style: text.style, ...(visibleFill ? { fill } : {}) };
      return [el];
    }
    const kind = SHAPE_MAP[prst] ?? 'rect';
    const adj = parseInt(path(spPr, 'a:prstGeom/a:avLst/a:gd')?.attrs.fmla?.replace('val ', '') ?? '16667', 10);
    return [
      {
        ...this.base(kind === 'line' ? this.lineRect(kid(spPr, 'a:xfrm'), r) : r),
        type: 'shape',
        shape: kind,
        fill: fill ?? 'none',
        stroke: { color: stroke.color ?? 'none', width: stroke.width, dash: stroke.dash },
        radius: kind === 'roundRect' ? Math.round((Math.min(r.w, r.h) * (Number.isFinite(adj) ? adj : 16667)) / 100000) : 0,
        ...(text.hasText ? { doc: text.doc, style: { ...text.style, align: text.style.align === 'left' && !kid(kid(txBody, 'a:p'), 'a:pPr')?.attrs.algn ? 'center' : text.style.align, valign: 'middle' as const } } : {}),
      },
    ];
  }

  private connector(n: XEl, m: Affine): SlideElement[] {
    const spPr = kid(n, 'p:spPr');
    const r = this.rect(kid(spPr, 'a:xfrm'), m);
    if (!r) return [];
    const st = this.stroke(spPr, kid(n, 'p:style'));
    return [
      {
        ...this.base(this.lineRect(kid(spPr, 'a:xfrm'), r)),
        type: 'shape',
        shape: 'line',
        fill: 'none',
        stroke: { color: st.color && st.color !== 'none' ? st.color : 'theme:text', width: st.width || 3, dash: st.dash },
        radius: 0,
      },
    ];
  }

  private async picture(n: XEl, m: Affine, inherit: { layout?: XEl; master?: XEl }, part: string): Promise<SlideElement[]> {
    // Bild im Platzhalter des Layouts: Es hat oft keine eigene Position, dann gilt die des Layouts (bzw. Masters).
    const ph = path(n, 'p:nvPicPr/p:nvPr/p:ph');
    const inherited = (src: XEl | undefined) => (ph ? this.rect(path(this.findPh(src, ph), 'p:spPr/a:xfrm'), m) : null);
    const r = this.rect(path(n, 'p:spPr/a:xfrm'), m) ?? inherited(inherit.layout) ?? inherited(inherit.master);
    if (!r) this.warnings.add('Ein Bild ohne Position wurde ausgelassen.');
    const embed = path(n, 'p:blipFill/a:blip')?.attrs['r:embed'];
    if (!r || !embed) return [];
    const src = await this.media(this.rels(part)[embed]?.target);
    if (!src) return [];
    return [{ ...this.base(r), type: 'image', src, alt: path(n, 'p:nvPicPr/p:cNvPr')?.attrs.descr ?? '', fit: 'cover', radius: 0 }];
  }

  /** Tabellen, Diagramme, SmartArt: nur der Text kommt mit. */
  private async frame(n: XEl, m: Affine, part: string): Promise<SlideElement[]> {
    const r = this.rect(kid(n, 'p:xfrm'), m);
    if (!r) return [];
    const data = path(n, 'a:graphic/a:graphicData');
    const lines: string[] = [];
    const tbl = kid(data, 'a:tbl');
    if (tbl) {
      for (const tr of kids(tbl, 'a:tr')) lines.push(kids(tr, 'a:tc').map((tc) => descendants(tc, 'a:p').map((p) => descendants(p, 'a:t').map(textOf).join('')).join(' ')).join('  |  '));
      this.warnings.add('Tabellen wurden als Text übernommen.');
    } else {
      const rid = descendants(data, 'c:chart')[0]?.attrs['r:id'];
      const dm = descendants(data, 'dgm:relIds')[0]?.attrs['r:dm'];
      const target = rid ? this.rels(part)[rid]?.target : dm ? this.rels(part)[dm]?.target : undefined;
      const x = target ? this.xml(target) : undefined;
      if (x) lines.push(...descendants(x, 'a:p').map((p) => descendants(p, 'a:t').map(textOf).join('')).filter(Boolean));
      if (rid) this.warnings.add('Diagramme wurden nicht übernommen, nur ihr Titel als Text.');
      else if (dm) this.warnings.add('SmartArt-Grafiken wurden als Text übernommen.');
      else if (!data?.children.length) return [];
      else this.warnings.add('Eingebettete Objekte (z. B. Videos, OLE) wurden ausgelassen.');
    }
    const text = lines.filter((l) => l.trim());
    if (!text.length) return [];
    return [
      {
        ...this.base(r),
        type: 'text',
        role: 'free',
        doc: { type: 'doc', content: text.map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] })) },
        style: defaultTextStyle('free', { size: 28, autoFit: true }),
      },
    ];
  }

  /* -------------------------------------------------- Übergang & Notizen */

  private transition(slide: XEl): Transition {
    const t = descendants(slide, 'p:transition')[0];
    const child = t?.children.find((c) => !c.name.startsWith('mc:') && c.name !== 'p:sndAc');
    if (!t || !child) return { type: 'none', duration: 400, direction: 'left' };
    const name = child.name.replace(/^p\d*:/, '');
    const type = name === 'fade' ? 'fade' : name === 'push' ? 'push' : name === 'wipe' ? 'wipe' : name === 'zoom' ? 'zoom' : ['cover', 'pull', 'split', 'randomBar'].includes(name) ? 'slide' : 'fade';
    const d = child.attrs.dir;
    const direction = d === 'r' ? 'right' : d === 'u' ? 'up' : d === 'd' ? 'down' : 'left';
    const spd = t.attrs.spd;
    return { type, duration: spd === 'slow' ? 1000 : spd === 'fast' ? 400 : 700, direction };
  }

  private notes(part: string): string {
    const np = this.relOfType(part, '/notesSlide');
    const x = np ? this.xml(np) : undefined;
    if (!x) return '';
    const body = kids(path(x, 'p:cSld/p:spTree'), 'p:sp').find((sp) => path(sp, 'p:nvSpPr/p:nvPr/p:ph')?.attrs.type === 'body');
    return kids(kid(body, 'p:txBody'), 'a:p')
      .map((p) => descendants(p, 'a:t').map(textOf).join(''))
      .join('\n')
      .trim();
  }

  /* ------------------------------------------------------------ Gesamt */

  async run(): Promise<{ deck: Deck; title: string | undefined }> {
    const pres = this.xml('ppt/presentation.xml');
    if (!pres) throw new PresentationImportError('In der Datei steckt keine PowerPoint-Präsentation (ppt/presentation.xml fehlt).');
    const sz = kid(pres, 'p:sldSz');
    this.cx = parseFloat(sz?.attrs.cx ?? '12192000') || 12192000;
    this.cy = parseFloat(sz?.attrs.cy ?? '6858000') || 6858000;
    const aspect: Aspect = aspectFor(this.cx, this.cy);
    this.sx = slideWidth(aspect) / this.cx;
    this.sy = SLIDE_H / this.cy;
    const root: Affine = { ax: this.sx, bx: 0, ay: this.sy, by: 0 };

    const presRels = this.rels('ppt/presentation.xml');
    const masterPart = this.relOfType('ppt/presentation.xml', '/slideMaster');
    this.master = masterPart ? this.xml(masterPart) : undefined;
    this.loadTheme(masterPart);

    const slideParts = kids(kid(pres, 'p:sldIdLst'), 'p:sldId')
      .map((s) => presRels[s.attrs['r:id']]?.target)
      .filter((t): t is string => !!t && !!this.f[t]);
    if (!slideParts.length) throw new PresentationImportError('Die Präsentation enthält keine Folien.');

    const slides: Slide[] = [];
    const bgs: (string | undefined)[] = [];
    let anim = false;
    for (const part of slideParts) {
      await this.ctx.yieldUi?.();
      const sld = this.xml(part)!;
      if (descendants(sld, 'p:timing')[0] && descendants(sld, 'p:timing')[0].children.length) anim = true;
      const layoutPart = this.relOfType(part, '/slideLayout');
      const layout = layoutPart ? this.xml(layoutPart) : undefined;
      const masterOfLayout = layoutPart ? this.relOfType(layoutPart, '/slideMaster') : undefined;
      const master = (masterOfLayout ? this.xml(masterOfLayout) : undefined) ?? this.master;
      const cSld = kid(sld, 'p:cSld');
      let background = await this.background(cSld, part);
      let bgFromLayout: Background | undefined;
      if (!background) bgFromLayout = (await this.background(kid(layout, 'p:cSld'), layoutPart ?? '')) ?? (await this.background(kid(master, 'p:cSld'), masterPart ?? ''));
      background ??= bgFromLayout;
      bgs.push(background?.kind === 'color' ? background.color : background?.kind === 'gradient' ? background.from : undefined);
      const elements = await this.collect(path(sld, 'p:cSld/p:spTree') ?? sld, root, { layout, master }, part);
      const data: SlideData = {
        layout: 'blank',
        background: background ?? { kind: 'theme' },
        transition: this.transition(sld),
        notes: this.notes(part),
        skip: sld.attrs.show === '0',
        elements,
      };
      slides.push({ id: newId('s'), data });
    }
    if (anim) this.warnings.add('Animationen wurden nicht übernommen; Folienübergänge nur grob.');

    const known = bgs.filter((c): c is string => !!c);
    const dark = known.length ? known.reduce((s, c) => s + luminance(c), 0) / known.length < 0.5 : false;
    const theme = THEMES.find((t) => t.id === (dark ? 'dunkel' : 'hell'))!;
    for (const s of slides) {
      const b = s.data.background;
      if (b.kind === 'color' && b.color.toUpperCase() === theme.colors.bg.toUpperCase()) s.data.background = { kind: 'theme' };
    }
    const title = textOf(kid(this.xml('docProps/core.xml'), 'dc:title')).trim() || undefined;
    return { deck: { theme: theme.id, aspect, slides }, title };
  }
}

export async function importPptx(bytes: Uint8Array, ctx: ImportContext): Promise<ImportResult> {
  let files: Files;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new PresentationImportError('Die Datei lässt sich nicht öffnen. Ist sie beschädigt oder passwortgeschützt?');
  }
  const imp = new Importer(files, ctx);
  const { deck, title } = await imp.run();
  return { title: title ?? '', deck, warnings: [...imp.warnings] };
}
