/**
 * Darstellung einer Folie – gemeinsam für Arbeitsfläche, Folienleiste, Vorführen und Block-Vorschau.
 * Zeichnet in logischen Einheiten (1920/1440 × 1080) und skaliert per CSS-Transform auf `width`.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { resolveSrc } from '@/editor/image/files';
import {
  FONT_STACKS,
  PLACEHOLDER_TEXT,
  SLIDE_H,
  isRichEmpty,
  resolveColor,
  slideWidth,
  type Aspect,
  type Background,
  type FontKey,
  type ImageElement,
  type RichDoc,
  type ShapeElement,
  type SlideData,
  type SlideElement,
  type TextElement,
  type TextStyle,
  type Theme,
} from '../model';

export type SlideMode = 'edit' | 'present' | 'thumb';

export interface SlideViewProps {
  data: SlideData;
  theme: Theme;
  aspect: Aspect;
  /** Angezeigte Breite in px. Höhe ergibt sich aus dem Seitenverhältnis. */
  width: number;
  mode: SlideMode;
  /** Elemente, die (noch) nicht gezeichnet werden (z. B. gerade bearbeitetes Textfeld). */
  hidden?: ReadonlySet<string>;
  /** Eigene Darstellung je Element (Aufbauten beim Vorführen). Gibt `undefined` zurück → Standard. */
  wrapElement?: (el: SlideElement, node: ReactNode) => ReactNode;
  /** Zusätzliche Ebene über den Elementen, in logischen Einheiten (Auswahl, Hilfslinien). */
  overlay?: ReactNode;
  className?: string;
}

export function fontFamily(font: FontKey, theme: Theme): string {
  if (font === 'heading') return theme.fonts.heading;
  if (font === 'body') return theme.fonts.body;
  return FONT_STACKS[font];
}

export function backgroundCss(bg: Background, theme: Theme): CSSProperties {
  switch (bg.kind) {
    case 'color':
      return { background: resolveColor(bg.color, theme) };
    case 'gradient':
      return { background: `linear-gradient(${bg.angle}deg, ${resolveColor(bg.from, theme)}, ${resolveColor(bg.to, theme)})` };
    case 'image':
      return { background: theme.colors.bg };
    default:
      return { background: theme.background };
  }
}

/** Bild-Quelle auflösen (`file:<id>` → Blob-URL). */
export function useResolvedSrc(src: string): string {
  const [url, setUrl] = useState(() => (src.startsWith('file:') ? '' : src));
  useEffect(() => {
    let alive = true;
    if (!src) return setUrl('');
    if (!src.startsWith('file:')) return setUrl(src);
    void resolveSrc(src).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [src]);
  return url;
}

export const SlideView = memo(function SlideView({ data, theme, aspect, width, mode, hidden, wrapElement, overlay, className }: SlideViewProps) {
  const W = slideWidth(aspect);
  const scale = width / W;
  const height = (width * SLIDE_H) / W;
  return (
    <div className={`ps-slide${className ? ` ${className}` : ''}`} style={{ width, height }} data-mode={mode}>
      <div
        className="ps-slide-inner"
        style={{ width: W, height: SLIDE_H, transform: `scale(${scale})`, color: theme.colors.text, fontFamily: theme.fonts.body, ...backgroundCss(data.background, theme) }}
      >
        {data.background.kind === 'image' && <BackgroundImage src={data.background.src} dim={data.background.dim} />}
        {data.elements.map((el) => {
          if (hidden?.has(el.id)) return null;
          const node = <ElementView key={el.id} el={el} theme={theme} mode={mode} />;
          return wrapElement ? <ElementSlot key={el.id}>{wrapElement(el, node) ?? node}</ElementSlot> : node;
        })}
        {overlay}
      </div>
    </div>
  );
});

const ElementSlot = ({ children }: { children: ReactNode }) => <>{children}</>;

function BackgroundImage({ src, dim }: { src: string; dim: number }) {
  const url = useResolvedSrc(src);
  return (
    <div className="ps-bg-image" style={{ backgroundImage: url ? `url("${url}")` : undefined }}>
      {dim > 0 && <div className="ps-bg-dim" style={{ opacity: dim }} />}
    </div>
  );
}

/** Rahmen eines Elements (Position, Größe, Drehung) in logischen Einheiten. */
export function elementBoxStyle(el: SlideElement): CSSProperties {
  return {
    position: 'absolute',
    left: el.x,
    top: el.y,
    width: el.w,
    height: Math.max(el.h, 1),
    transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
    opacity: el.opacity,
  };
}

export const ElementView = memo(function ElementView({ el, theme, mode }: { el: SlideElement; theme: Theme; mode: SlideMode }) {
  return (
    <div className={`ps-el ps-el-${el.type}`} style={elementBoxStyle(el)} data-el={el.id}>
      {el.type === 'text' && <TextBox el={el} theme={theme} mode={mode} />}
      {el.type === 'shape' && <ShapeBox el={el} theme={theme} mode={mode} />}
      {el.type === 'image' && <ImageBox el={el} mode={mode} />}
    </div>
  );
});

/* ------------------------------------------------------------------ Text */

export function textCss(style: TextStyle, theme: Theme): CSSProperties {
  return {
    fontFamily: fontFamily(style.font, theme),
    fontSize: style.size,
    fontWeight: style.weight || (style.font === 'heading' ? theme.headingWeight : 400),
    color: resolveColor(style.color, theme),
    textAlign: style.align,
    lineHeight: style.lineHeight,
  };
}

const VALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const;

function TextBox({ el, theme, mode }: { el: TextElement; theme: Theme; mode: SlideMode }) {
  const empty = isRichEmpty(el.doc);
  if (empty && mode === 'present') return null;
  return (
    <div className="ps-text-frame" style={{ justifyContent: VALIGN[el.style.valign], background: el.fill ? resolveColor(el.fill, theme) : undefined }}>
      <FitText style={el.style} theme={theme} fit={el.style.autoFit} h={el.h} deps={el.doc}>
        {empty ? <p className="ps-placeholder">{PLACEHOLDER_TEXT[el.role]}</p> : <RichContent doc={el.doc} />}
      </FitText>
    </div>
  );
}

/** Text, der bei `fit` so weit verkleinert wird, bis er in die Höhe `h` passt. */
export function FitText({ style, theme, fit, h, deps, children }: { style: TextStyle; theme: Theme; fit: boolean; h: number; deps: unknown; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [factor, setFactor] = useState(1);
  useLayoutEffect(() => {
    if (!fit) return setFactor(1);
    const box = ref.current;
    if (!box) return;
    let f = 1;
    box.style.fontSize = `${style.size}px`;
    for (let i = 0; i < 12 && box.scrollHeight > h + 1 && f > 0.3; i++) {
      f *= 0.9;
      box.style.fontSize = `${style.size * f}px`;
    }
    setFactor(f);
  }, [fit, h, style.size, style.font, style.lineHeight, deps]);
  return (
    <div ref={ref} className="ps-text" style={{ ...textCss(style, theme), fontSize: style.size * factor }}>
      {children}
    </div>
  );
}

type RichNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: RichNode[] };

/** Rich-Text ohne TipTap darstellen (schnell, auch für Vorschaubilder). */
export function RichContent({ doc }: { doc: RichDoc }) {
  return <>{(doc.content as RichNode[] | undefined)?.map((n, i) => renderNode(n, i))}</>;
}

function renderNode(n: RichNode, key: number): ReactNode {
  const kids = n.content?.map((c, i) => renderNode(c, i));
  const align = n.attrs?.textAlign as CSSProperties['textAlign'] | undefined;
  switch (n.type) {
    case 'paragraph':
      return (
        <p key={key} style={align ? { textAlign: align } : undefined}>
          {kids?.length ? kids : <br />}
        </p>
      );
    case 'heading':
      return (
        <p key={key} className={`ps-h${n.attrs?.level ?? 1}`} style={align ? { textAlign: align } : undefined}>
          {kids?.length ? kids : <br />}
        </p>
      );
    case 'bulletList':
      return <ul key={key}>{kids}</ul>;
    case 'orderedList':
      return <ol key={key}>{kids}</ol>;
    case 'listItem':
      return <li key={key}>{kids}</li>;
    case 'hardBreak':
      return <br key={key} />;
    case 'text':
      return <Marked key={key} text={n.text ?? ''} marks={n.marks ?? []} />;
    default:
      return kids ? <div key={key}>{kids}</div> : null;
  }
}

function Marked({ text, marks }: { text: string; marks: { type: string; attrs?: Record<string, unknown> }[] }) {
  let out: ReactNode = text;
  for (const m of marks) {
    switch (m.type) {
      case 'bold':
        out = <strong>{out}</strong>;
        break;
      case 'italic':
        out = <em>{out}</em>;
        break;
      case 'underline':
        out = <u>{out}</u>;
        break;
      case 'strike':
        out = <s>{out}</s>;
        break;
      case 'code':
        out = <code>{out}</code>;
        break;
      case 'textStyle':
        if (m.attrs?.color) out = <span style={{ color: String(m.attrs.color) }}>{out}</span>;
        break;
      case 'highlight':
        out = <mark style={m.attrs?.color ? { background: String(m.attrs.color) } : undefined}>{out}</mark>;
        break;
      case 'link':
        out = <span className="ps-link">{out}</span>;
        break;
    }
  }
  return <>{out}</>;
}

/* ----------------------------------------------------------------- Formen */

/** SVG-Pfad einer Form im Rahmen w×h. */
export function shapePath(el: ShapeElement): string {
  const { w, h } = el;
  switch (el.shape) {
    case 'ellipse':
      return `M ${w / 2} 0 A ${w / 2} ${h / 2} 0 1 1 ${w / 2} ${h} A ${w / 2} ${h / 2} 0 1 1 ${w / 2} 0 Z`;
    case 'triangle':
      return `M ${w / 2} 0 L ${w} ${h} L 0 ${h} Z`;
    case 'diamond':
      return `M ${w / 2} 0 L ${w} ${h / 2} L ${w / 2} ${h} L 0 ${h / 2} Z`;
    case 'arrow': {
      const head = Math.min(w * 0.4, h);
      const t = h * 0.3;
      return `M 0 ${t} L ${w - head} ${t} L ${w - head} 0 L ${w} ${h / 2} L ${w - head} ${h} L ${w - head} ${h - t} L 0 ${h - t} Z`;
    }
    case 'line':
      return `M 0 ${h / 2} L ${w} ${h / 2}`;
    case 'star': {
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.2 : 0.5;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        pts.push(`${w / 2 + Math.cos(a) * r * w} ${h / 2 + Math.sin(a) * r * h * 1.05 + h * 0.03}`);
      }
      return `M ${pts.join(' L ')} Z`;
    }
    case 'bubble': {
      const r = Math.min(40, w / 4, h / 4);
      const bh = h * 0.8;
      return `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${bh - r} Q ${w} ${bh} ${w - r} ${bh} H ${w * 0.35} L ${w * 0.18} ${h} L ${w * 0.22} ${bh} H ${r} Q 0 ${bh} 0 ${bh - r} V ${r} Q 0 0 ${r} 0 Z`;
    }
    case 'roundRect': {
      const r = Math.min(el.radius, w / 2, h / 2);
      return `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
    }
    default:
      return `M 0 0 H ${w} V ${h} H 0 Z`;
  }
}

const DASH = { solid: undefined, dashed: '4 3', dotted: '0.5 2.5' } as const;

function ShapeBox({ el, theme, mode }: { el: ShapeElement; theme: Theme; mode: SlideMode }) {
  const sw = el.stroke.color !== 'none' ? el.stroke.width : 0;
  const dash = DASH[el.stroke.dash];
  const line = el.shape === 'line';
  const h = Math.max(el.h, 1);
  return (
    <>
      <svg className="ps-shape" width={el.w} height={h} viewBox={`${-sw / 2} ${-sw / 2} ${el.w + sw} ${h + sw}`} overflow="visible" preserveAspectRatio="none">
        <path
          d={shapePath({ ...el, h })}
          fill={line ? 'none' : resolveColor(el.fill, theme)}
          stroke={sw ? resolveColor(el.stroke.color, theme) : 'none'}
          strokeWidth={sw}
          strokeDasharray={dash ? dash.split(' ').map((n) => Number(n) * Math.max(sw, 1)).join(' ') : undefined}
          strokeLinecap={line || el.stroke.dash === 'dotted' ? 'round' : undefined}
          strokeLinejoin="round"
        />
      </svg>
      {el.doc && el.style && !isRichEmpty(el.doc) && (
        <div className="ps-text-frame ps-shape-text" style={{ justifyContent: VALIGN[el.style.valign] }}>
          <FitText style={el.style} theme={theme} fit={el.style.autoFit} h={el.h} deps={el.doc}>
            <RichContent doc={el.doc} />
          </FitText>
        </div>
      )}
      {mode === 'edit' && null}
    </>
  );
}

/* ------------------------------------------------------------------ Bilder */

function ImageBox({ el, mode }: { el: ImageElement; mode: SlideMode }) {
  const url = useResolvedSrc(el.src);
  if (!el.src) return mode === 'present' ? null : <div className="ps-image-empty">Bild</div>;
  return url ? (
    <img className="ps-image" src={url} alt={el.alt} draggable={false} style={{ objectFit: el.fit, borderRadius: el.radius }} />
  ) : (
    <div className="ps-image-loading" style={{ borderRadius: el.radius }} />
  );
}
