/** OpenDocument-Präsentation (.odp, .otp; LibreOffice, OpenOffice, Google Folien als ODP) → Mitschrift-Präsentation. */
import { lineGeo } from './lines';
import { strFromU8, unzipSync } from 'fflate';
import {
  type Aspect,
  type Background,
  type RichDoc,
  type ShapeKind,
  type Slide,
  type SlideElement,
  type TextRole,
  type TextStyle,
  SLIDE_H,
  THEMES,
  defaultTextStyle,
  newId,
  richText,
  slideWidth,
} from '@/blocks/presentation/model';
import { type XEl, descendants, kid, kids, parseXml, path, textOf } from './xml';
import { type ImportContext, type ImportResult, PresentationImportError, aspectFor, lengthToCm, luminance, mimeOf } from './units';

type Node = Record<string, unknown>;
const A = {
  fill: 'draw:fill',
  fillColor: 'draw:fill-color',
  stroke: 'draw:stroke',
  strokeColor: 'svg:stroke-color',
  strokeWidth: 'svg:stroke-width',
};

class Importer {
  private styles = new Map<string, XEl>();
  private orderedLists = new Set<string>();
  warnings = new Set<string>();
  private pageW = 28;
  private pageH = 15.75;
  private W = 1920;

  constructor(
    private files: Record<string, Uint8Array>,
    private ctx: ImportContext,
  ) {}

  private xml(p: string) {
    return this.files[p] ? parseXml(strFromU8(this.files[p])) : undefined;
  }

  private cmX = (cm: number) => Math.round((cm / this.pageW) * this.W);
  private cmY = (cm: number) => Math.round((cm / this.pageH) * SLIDE_H);

  private collectStyles(root: XEl | undefined) {
    for (const group of ['office:styles', 'office:automatic-styles']) {
      for (const s of kids(kid(root, group), 'style:style')) this.styles.set(s.attrs['style:name'], s);
      for (const l of kids(kid(root, group), 'text:list-style')) if (kid(l, 'text:list-level-style-number')) this.orderedLists.add(l.attrs['style:name']);
    }
  }

  /** Eigenschaft eines Stils (folgt `style:parent-style-name`). */
  private prop(name: string | undefined, group: string, attr: string): string | undefined {
    for (let i = 0; name && i < 6; i++) {
      const st = this.styles.get(name);
      if (!st) return undefined;
      const v = kid(st, group)?.attrs[attr];
      if (v !== undefined) return v;
      name = st.attrs['style:parent-style-name'];
    }
    return undefined;
  }

  private props(names: (string | undefined)[], group: string, attr: string) {
    for (const n of names) {
      const v = this.prop(n, group, attr);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  /* ----------------------------------------------------------- Text */

  private buildText(container: XEl, role: TextRole, styleNames: (string | undefined)[], bulletsDefault: boolean) {
    const blocks: Node[] = [];
    let list: { type: string; items: Node[] } | null = null;
    let first: { size?: number; color?: string; align?: TextStyle['align'] } = {};
    const flush = () => {
      if (list) {
        blocks.push({ type: list.type, content: list.items });
        list = null;
      }
    };
    const markOf = (names: (string | undefined)[]): Node[] => {
      const marks: Node[] = [];
      const tp = 'style:text-properties';
      if (this.props(names, tp, 'fo:font-weight') === 'bold') marks.push({ type: 'bold' });
      if (this.props(names, tp, 'fo:font-style') === 'italic') marks.push({ type: 'italic' });
      const u = this.props(names, tp, 'style:text-underline-style');
      if (u && u !== 'none') marks.push({ type: 'underline' });
      const s = this.props(names, tp, 'style:text-line-through-style');
      if (s && s !== 'none') marks.push({ type: 'strike' });
      return marks;
    };
    const inline = (el: XEl, names: (string | undefined)[], out: Node[]) => {
      for (const n of el.nodes) {
        if (typeof n === 'string') {
          const t = n.replace(/\s+/g, ' ');
          if (!t) continue;
          const marks = markOf(names);
          const color = this.props(names, 'style:text-properties', 'fo:color');
          const size = lengthToCm(this.props(names, 'style:text-properties', 'fo:font-size'));
          if (size && first.size === undefined && t.trim()) first.size = size;
          if (color && /^#[0-9a-fA-F]{6}$/.test(color) && first.color === undefined && t.trim()) first.color = color.toUpperCase();
          if (color && /^#[0-9a-fA-F]{6}$/.test(color) && color.toUpperCase() !== first.color) marks.push({ type: 'textStyle', attrs: { color: color.toUpperCase() } });
          out.push(marks.length ? { type: 'text', text: t, marks } : { type: 'text', text: t });
        } else if (n.name === 'text:span' || n.name === 'text:a') inline(n, [n.attrs['text:style-name'], ...names], out);
        else if (n.name === 'text:s') out.push({ type: 'text', text: ' '.repeat(parseInt(n.attrs['text:c'] ?? '1', 10)) });
        else if (n.name === 'text:tab') out.push({ type: 'text', text: '    ' });
        else if (n.name === 'text:line-break') out.push({ type: 'hardBreak' });
      }
    };
    const para = (p: XEl): Node => {
      const names = [p.attrs['text:style-name'], ...styleNames];
      const al = this.props(names, 'style:paragraph-properties', 'fo:text-align');
      const align = al === 'center' ? 'center' : al === 'end' || al === 'right' ? 'right' : al === 'justify' ? 'justify' : al ? 'left' : undefined;
      if (align && !first.align) first.align = align;
      const out: Node[] = [];
      inline(p, names, out);
      // Führende/abschließende Leerzeichen kappen.
      const f = out[0];
      if (f?.type === 'text') f.text = (f.text as string).replace(/^ /, '');
      const l = out[out.length - 1];
      if (l?.type === 'text') l.text = (l.text as string).replace(/ $/, '');
      const content = out.filter((o) => o.type !== 'text' || o.text);
      return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
    };
    const walkList = (l: XEl) => {
      const ordered = this.orderedLists.has(l.attrs['text:style-name'] ?? '');
      for (const li of kids(l, 'text:list-item')) {
        for (const c of li.children) {
          if (c.name === 'text:p' || c.name === 'text:h') {
            const t = ordered ? 'orderedList' : 'bulletList';
            if (!list || list.type !== t) {
              flush();
              list = { type: t, items: [] };
            }
            list.items.push({ type: 'listItem', content: [para(c)] });
          } else if (c.name === 'text:list') walkList(c);
        }
      }
    };
    for (const c of container.children) {
      if (c.name === 'text:list') walkList(c);
      else if (c.name === 'text:p' || c.name === 'text:h') {
        if (bulletsDefault && textOf(c).trim()) {
          if (!list || list.type !== 'bulletList') {
            flush();
            list = { type: 'bulletList', items: [] };
          }
          list.items.push({ type: 'listItem', content: [para(c)] });
        } else {
          flush();
          blocks.push(para(c));
        }
      }
    }
    flush();
    while (blocks.length > 1 && blocks[blocks.length - 1].type === 'paragraph' && !blocks[blocks.length - 1].content) blocks.pop();
    const doc: RichDoc = { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
    const sizeCm = first.size ?? ((role === 'title' ? 44 : role === 'subtitle' ? 28 : role === 'body' ? 24 : 18) / 72) * 2.54;
    const va = this.props(styleNames, 'style:graphic-properties', 'draw:textarea-vertical-align');
    const style = defaultTextStyle(role, {
      size: Math.max(8, Math.round((sizeCm / this.pageH) * SLIDE_H)),
      align: first.align ?? 'left',
      valign: va === 'middle' ? 'middle' : va === 'bottom' ? 'bottom' : role === 'title' ? 'middle' : 'top',
      color: first.color ?? 'theme:text',
      autoFit: role !== 'free',
    });
    return { doc, style, hasText: !!richText(doc).trim() };
  }

  /* --------------------------------------------------------- Formen */

  private rect(el: XEl) {
    const x = lengthToCm(el.attrs['svg:x']);
    const y = lengthToCm(el.attrs['svg:y']);
    const w = lengthToCm(el.attrs['svg:width']);
    const h = lengthToCm(el.attrs['svg:height']);
    if (w === null || h === null) return null;
    // Gedrehte Formen haben statt x/y ein `draw:transform="rotate (Bogenmaß) translate (x y)"` (Drehpunkt: linke obere Ecke).
    const tf = el.attrs['draw:transform'];
    const at = tf?.match(/translate\s*\(\s*(\S+?)[\s,]+([^\s)]+)\s*\)/);
    if (tf && at) {
      const tx = lengthToCm(at[1]);
      const ty = lengthToCm(at[2]);
      const a = -(parseFloat(tf.match(/rotate\s*\(\s*([-\d.eE]+)/)?.[1] ?? '0') || 0);
      if (tx !== null && ty !== null) {
        const cx = tx + (w / 2) * Math.cos(a) - (h / 2) * Math.sin(a);
        const cy = ty + (w / 2) * Math.sin(a) + (h / 2) * Math.cos(a);
        return { x: this.cmX(cx - w / 2), y: this.cmY(cy - h / 2), w: this.cmX(w), h: this.cmY(h), rotation: Math.round(((((a * 180) / Math.PI) % 360) + 360) % 360 * 10) / 10 };
      }
    }
    if (x === null || y === null) return null;
    return { x: this.cmX(x), y: this.cmY(y), w: this.cmX(w), h: this.cmY(h), rotation: 0 };
  }

  private paint(names: (string | undefined)[], isShape: boolean) {
    const gp = 'style:graphic-properties';
    const fillKind = this.props(names, gp, A.fill);
    const fillColor = this.props(names, gp, A.fillColor);
    const fill = fillKind === 'none' ? 'none' : fillKind === 'solid' || (!fillKind && fillColor) ? (fillColor ?? 'none') : isShape && !fillKind ? '#729FCF' : 'none';
    const strokeKind = this.props(names, gp, A.stroke);
    const strokeColor = this.props(names, gp, A.strokeColor);
    const noStroke = strokeKind === 'none' || (!strokeKind && !isShape);
    const w = lengthToCm(this.props(names, gp, A.strokeWidth)) ?? 0.03;
    return {
      fill: fill.toUpperCase().startsWith('#') ? fill.toUpperCase() : fill,
      stroke: {
        color: noStroke ? 'none' : (strokeColor?.toUpperCase() ?? (isShape ? '#3465A4' : 'none')),
        width: noStroke ? 0 : Math.max(1, this.cmX(w)),
        dash: (strokeKind === 'dash' ? 'dashed' : 'solid') as 'solid' | 'dashed',
      },
    };
  }

  private async elements(parent: XEl): Promise<SlideElement[]> {
    const out: SlideElement[] = [];
    for (const n of parent.children) {
      if (n.name === 'draw:g') {
        out.push(...(await this.elements(n)));
        continue;
      }
      const base = (r: NonNullable<ReturnType<Importer['rect']>>) => ({ id: newId(), ...r, opacity: 1 });
      const names = [n.attrs['draw:style-name'], n.attrs['presentation:style-name']];
      if (n.name === 'draw:frame') {
        const r = this.rect(n);
        if (!r) continue;
        const cls = n.attrs['presentation:class'];
        if (['page-number', 'footer', 'date-time', 'header', 'notes'].includes(cls ?? '')) continue;
        const tb = kid(n, 'draw:text-box');
        const img = kid(n, 'draw:image');
        if (tb) {
          const role: TextRole = cls === 'title' ? 'title' : cls === 'subtitle' ? 'subtitle' : cls === 'outline' ? 'body' : 'free';
          const t = this.buildText(tb, role, names, false);
          if (!t.hasText) continue;
          const fill = this.paint(names, false).fill;
          out.push({ ...base(r), type: 'text', role, doc: t.doc, style: t.style, ...(fill !== 'none' ? { fill } : {}) });
        } else if (img) {
          const href = (img.attrs['xlink:href'] ?? '').replace(/^\.\//, '');
          const bytes = this.files[href];
          const mime = mimeOf(href);
          if (bytes && mime) {
            const src = await this.ctx.storeImage(new Blob([bytes as BlobPart], { type: mime })).catch(() => null);
            if (src) out.push({ ...base(r), type: 'image', src, alt: textOf(kid(n, 'svg:desc')).trim(), fit: 'cover', radius: 0 });
          } else this.warnings.add('Bilder in einem nicht unterstützten Format (z. B. EMF, WMF) wurden ausgelassen.');
        } else if (kid(n, 'draw:object') || kid(n, 'draw:object-ole') || kid(n, 'draw:plugin')) this.warnings.add('Diagramme, eingebettete Objekte und Medien wurden nicht übernommen.');
        continue;
      }
      let kind: ShapeKind | null = null;
      if (n.name === 'draw:rect') kind = 'rect';
      else if (n.name === 'draw:ellipse' || n.name === 'draw:circle') kind = 'ellipse';
      else if (n.name === 'draw:custom-shape') {
        const t = (kid(n, 'draw:enhanced-geometry')?.attrs['draw:type'] ?? 'rectangle').toLowerCase();
        kind = t.includes('ellipse') || t === 'circle' ? 'ellipse' : t.includes('round') && t.includes('rect') && !t.includes('callout') ? 'roundRect' : t.includes('callout') ? 'bubble' : t.includes('triangle') ? 'triangle' : t.includes('diamond') ? 'diamond' : t.includes('arrow') ? 'arrow' : t.includes('star') ? 'star' : 'rect';
      } else if (n.name === 'draw:line' || n.name === 'draw:connector') kind = 'line';
      if (!kind) continue;
      let r;
      if (kind === 'line') {
        const x1 = lengthToCm(n.attrs['svg:x1']);
        const y1 = lengthToCm(n.attrs['svg:y1']);
        const x2 = lengthToCm(n.attrs['svg:x2']);
        const y2 = lengthToCm(n.attrs['svg:y2']);
        if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
        r = lineGeo(this.cmX(x1), this.cmY(y1), this.cmX(x2), this.cmY(y2));
      } else r = this.rect(n);
      if (!r) continue;
      const paint = this.paint(names, true);
      const t = this.buildText(n, 'free', names, false);
      out.push({
        ...base(r),
        type: 'shape',
        shape: kind,
        fill: kind === 'line' ? 'none' : paint.fill,
        stroke: kind === 'line' && paint.stroke.color === 'none' ? { color: 'theme:text', width: 3, dash: 'solid' } : paint.stroke,
        radius: kind === 'roundRect' ? Math.round(Math.min(r.w, r.h) * 0.16) : 0,
        ...(t.hasText ? { doc: t.doc, style: { ...t.style, align: 'center' as const, valign: 'middle' as const } } : {}),
      });
    }
    return out;
  }

  /* ------------------------------------------------------------ Gesamt */

  async run() {
    const content = this.xml('content.xml');
    if (!content) throw new PresentationImportError('In der Datei steckt keine OpenDocument-Präsentation (content.xml fehlt).');
    const styles = this.xml('styles.xml');
    this.collectStyles(styles);
    this.collectStyles(content);
    const plp = descendants(styles, 'style:page-layout-properties')[0] ?? descendants(content, 'style:page-layout-properties')[0];
    this.pageW = lengthToCm(plp?.attrs['fo:page-width']) || 28;
    this.pageH = lengthToCm(plp?.attrs['fo:page-height']) || 15.75;
    const aspect: Aspect = aspectFor(this.pageW, this.pageH);
    this.W = slideWidth(aspect);
    const masterBg = new Map<string, string | undefined>();
    for (const mp of descendants(styles, 'style:master-page')) masterBg.set(mp.attrs['style:name'], mp.attrs['draw:style-name']);

    const pages = descendants(kid(kid(content, 'office:body'), 'office:presentation'), 'draw:page');
    if (!pages.length) throw new PresentationImportError('Die Präsentation enthält keine Folien.');
    const slides: Slide[] = [];
    const bgLum: number[] = [];
    for (const page of pages) {
      await this.ctx.yieldUi?.();
      const pstyle = page.attrs['draw:style-name'];
      const dp = 'style:drawing-page-properties';
      const bgNames = [pstyle, masterBg.get(page.attrs['draw:master-page-name'] ?? '')];
      const kindFill = this.props(bgNames, dp, A.fill);
      const color = this.props(bgNames, dp, A.fillColor);
      let background: Background = { kind: 'theme' };
      if (kindFill === 'solid' && color) {
        background = { kind: 'color', color: color.toUpperCase() };
        bgLum.push(luminance(color));
      }
      const notesFrame = descendants(kid(page, 'presentation:notes'), 'draw:frame').find((f) => f.attrs['presentation:class'] === 'notes');
      const notes = notesFrame ? descendants(notesFrame, 'text:p').map((p) => textOf(p)).join('\n').trim() : '';
      slides.push({
        id: newId('s'),
        data: { layout: 'blank', background, transition: { type: 'none', duration: 400, direction: 'left' }, notes, skip: false, elements: await this.elements(page) },
      });
    }
    const dark = bgLum.length ? bgLum.reduce((a, b) => a + b, 0) / bgLum.length < 0.5 : false;
    const theme = THEMES.find((t) => t.id === (dark ? 'dunkel' : 'hell'))!;
    for (const s of slides) if (s.data.background.kind === 'color' && s.data.background.color === theme.colors.bg.toUpperCase()) s.data.background = { kind: 'theme' };
    if (descendants(content, 'anim:par').length) this.warnings.add('Animationen wurden nicht übernommen.');
    const title = textOf(path(this.xml('meta.xml'), 'office:meta/dc:title')).trim();
    return { title, deck: { theme: theme.id, aspect, slides } };
  }
}

export async function importOdp(bytes: Uint8Array, ctx: ImportContext): Promise<ImportResult> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new PresentationImportError('Die Datei lässt sich nicht öffnen. Ist sie beschädigt?');
  }
  const imp = new Importer(files, ctx);
  const { title, deck } = await imp.run();
  return { title, deck, warnings: [...imp.warnings] };
}
