/**
 * Darstellung der Morph-Paare beim Vorführen („Morphen“). Ein Fortschritt `p` (0–1, mit Easing) treibt
 * Rahmen, Farben, Umriss und Text; danach wird das normale Endobjekt gezeigt.
 */
import { animate } from 'motion/react';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { RichContent, shapePath, textCss, useResolvedSrc } from '../render/SlideView';
import { isRichEmpty, resolveColor, type ImageElement, type RichDoc, type ShapeElement, type SlideElement, type TextElement, type TextStyle, type Theme } from '../model';
import { alignOutline, docText, lcsPairs, tokenize, type MorphPair } from './morph';

export const MORPH_EASE = [0.4, 0, 0.2, 1] as const;
const N_POINTS = 128;

const L = (a: number, b: number, p: number) => a + (b - a) * p;
/** Kürzester Drehweg zu `to`. */
const nearAngle = (from: number, to: number) => to + ((((from - to) % 360) + 540) % 360) - 180;

/** Farbmischung (CSS), `p` = Anteil von `b`. */
export function mix(a: string, b: string, p: number): string {
  if (a === b) return a;
  if (p <= 0) return a;
  if (p >= 1) return b;
  return `color-mix(in srgb, ${a} ${((1 - p) * 100).toFixed(2)}%, ${b} ${(p * 100).toFixed(2)}%)`;
}

/** Fortschritt 0→1 über `ms`, startet erst wenn `enabled`. */
function useProgress(ms: number, enabled: boolean): number {
  const [p, setP] = useState(ms <= 0 ? 1 : 0);
  useLayoutEffect(() => {
    if (!enabled) return;
    if (ms <= 0) return setP(1);
    setP(0);
    const c = animate(0, 1, { duration: ms / 1000, ease: MORPH_EASE, onUpdate: setP, onComplete: () => setP(1) });
    return () => c.stop();
  }, [ms, enabled]);
  return p;
}

const VALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const;
const hasDoc = (el: SlideElement): el is TextElement | (ShapeElement & { doc: RichDoc; style: TextStyle }) => el.type !== 'image' && !!el.doc && !!el.style && !isRichEmpty(el.doc);

/* ---------------------------------------------------------------- Text */

type TextLike = { doc: RichDoc; style: TextStyle };

/** Text zweier Seiten übereinander: gleicher Inhalt → ein Text, sonst Überblendung. */
function TextFrames({ a, b, p, theme, shapeText }: { a?: TextLike; b?: TextLike; p: number; theme: Theme; shapeText?: boolean }) {
  const ref = b ?? a;
  if (!ref) return null;
  const size = L(a?.style.size ?? ref.style.size, b?.style.size ?? ref.style.size, p);
  const color = mix(resolveColor((a ?? ref).style.color, theme), resolveColor((b ?? ref).style.color, theme), p);
  const same = a && b && JSON.stringify(a.doc) === JSON.stringify(b.doc);
  const layer = (t: TextLike, op: number, key: string) => (
    <div key={key} className={`ps-text-frame${shapeText ? ' ps-shape-text' : ''}`} style={{ justifyContent: VALIGN[t.style.valign], opacity: op }}>
      <div className="ps-text" style={{ ...textCss(t.style, theme), fontSize: size, color }}>
        <RichContent doc={t.doc} />
      </div>
    </div>
  );
  if (!a || !b || same) return layer(b ?? a!, !a ? p : !b ? 1 - p : 1, 'one');
  return (
    <>
      {layer(a, 1 - p, 'a')}
      {layer(b, p, 'b')}
    </>
  );
}

/* --------------------------------------------------------------- Formen */

/** Gleichmäßig abgetasteter Umriss (0–1) im Browser über getPointAtLength. */
function sampleOutline(el: ShapeElement): [number, number][] {
  const h = Math.max(el.h, 1);
  const w = Math.max(el.w, 1);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', shapePath({ ...el, w, h }));
  const len = path.getTotalLength();
  const out: [number, number][] = [];
  for (let i = 0; i < N_POINTS; i++) {
    const pt = path.getPointAtLength((len * i) / N_POINTS);
    out.push([pt.x / w, pt.y / h]);
  }
  return out;
}

const DASH = { solid: undefined, dashed: '4 3', dotted: '0.5 2.5' } as const;

function MorphShape({ from, to, w, h, p, theme }: { from: ShapeElement; to: ShapeElement; w: number; h: number; p: number; theme: Theme }) {
  const sameKind = from.shape === to.shape;
  const pts = useMemo(() => {
    if (sameKind) return null;
    const a = sampleOutline(from);
    return [a, alignOutline(a, sampleOutline(to))] as const;
  }, [sameKind, from, to]);
  const sw0 = from.stroke.color !== 'none' ? from.stroke.width : 0;
  const sw1 = to.stroke.color !== 'none' ? to.stroke.width : 0;
  const sw = L(sw0, sw1, p);
  const line = to.shape === 'line';
  const hh = Math.max(h, 1);
  let d: string;
  if (pts) {
    d = `M ${pts[0].map(([x, y], i) => `${L(x, pts[1][i][0], p) * w} ${L(y, pts[1][i][1], p) * hh}`).join(' L ')} Z`;
  } else {
    d = shapePath({ ...to, w, h: hh, radius: L(from.radius, to.radius, p) });
  }
  const dashSrc = sw1 > 0 ? to.stroke.dash : from.stroke.dash;
  const dash = DASH[dashSrc];
  const strokeColor = mix(sw0 ? resolveColor(from.stroke.color, theme) : 'transparent', sw1 ? resolveColor(to.stroke.color, theme) : 'transparent', p);
  return (
    <svg className="ps-shape" width={w} height={hh} viewBox={`${-sw / 2} ${-sw / 2} ${w + sw} ${hh + sw}`} overflow="visible" preserveAspectRatio="none">
      <path
        d={d}
        style={{ fill: line ? 'none' : mix(from.shape === 'line' ? 'transparent' : resolveColor(from.fill, theme), resolveColor(to.fill, theme), p), stroke: sw ? strokeColor : 'none' }}
        strokeWidth={sw}
        strokeDasharray={dash ? dash.split(' ').map((n) => Number(n) * Math.max(sw, 1)).join(' ') : undefined}
        strokeLinecap={line || dashSrc === 'dotted' ? 'round' : undefined}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* ---------------------------------------------------------------- Bilder */

function ImageSide({ el, radius, fit }: { el: ImageElement; radius: number; fit?: 'cover' | 'contain' }) {
  const url = useResolvedSrc(el.src);
  return url ? <img className="ps-image" src={url} alt="" draggable={false} style={{ objectFit: fit ?? el.fit, borderRadius: radius }} /> : <div className="ps-image-loading" style={{ borderRadius: radius }} />;
}

/** Eine Seite eines Paares bei Objektartwechsel: Inhalt im aktuellen Rahmen. */
function SideView({ el, w, h, theme }: { el: SlideElement; w: number; h: number; theme: Theme }) {
  if (el.type === 'image') return <ImageSide el={el} radius={el.radius} />;
  if (el.type === 'shape') {
    const sw = el.stroke.color !== 'none' ? el.stroke.width : 0;
    const line = el.shape === 'line';
    const eh = Math.max(el.h, 1);
    return (
      <>
        <svg className="ps-shape" width={w} height={h} viewBox={`${-sw / 2} ${-sw / 2} ${el.w + sw} ${eh + sw}`} overflow="visible" preserveAspectRatio="none">
          <path d={shapePath({ ...el, h: eh })} fill={line ? 'none' : resolveColor(el.fill, theme)} stroke={sw ? resolveColor(el.stroke.color, theme) : 'none'} strokeWidth={sw} strokeLinejoin="round" />
        </svg>
        {hasDoc(el) && <TextFrames b={{ doc: el.doc!, style: el.style! }} p={1} theme={theme} shapeText />}
      </>
    );
  }
  return (
    <div className="ps-text-frame" style={{ background: el.fill ? resolveColor(el.fill, theme) : undefined }}>
      <TextFrames b={{ doc: el.doc, style: el.style }} p={1} theme={theme} />
    </div>
  );
}

/* ------------------------------------------------------------ Wörter/Zeichen */

interface Tok {
  t: string;
  x: number;
  y: number;
  h: number;
}
interface TokPlan {
  oldT: Tok[];
  newT: Tok[];
  pairs: [number, number][];
}

/** Unsichtbarer Text in Endlage, dessen Teile gemessen werden (Maße in Folieneinheiten). */
function MeasureText({ el, mode, side, theme }: { el: TextElement; mode: 'word' | 'char'; side: 'old' | 'new'; theme: Theme }) {
  const lines = docText(el.doc).split('\n');
  let k = 0;
  return (
    <div data-morph-measure={side} style={{ position: 'absolute', left: el.x, top: el.y, width: el.w, height: Math.max(el.h, 1), visibility: 'hidden', pointerEvents: 'none' }}>
      <div className="ps-text-frame" style={{ justifyContent: VALIGN[el.style.valign] }}>
        <div className="ps-text" style={textCss(el.style, theme)}>
          {lines.map((line, li) => (
            <p key={li}>
              {line.split(/\s+/).filter(Boolean).map((word, wi) => (
                <span key={wi}>
                  {wi > 0 ? ' ' : ''}
                  {mode === 'word' ? (
                    <span data-tok={k++}>{word}</span>
                  ) : (
                    Array.from(word).map((c) => (
                      <span key={k} data-tok={k++}>
                        {c}
                      </span>
                    ))
                  )}
                </span>
              ))}
              {!line.trim() && <br />}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Vergleichsschlüssel: ohne Satzzeichen, Groß-/Kleinschreibung egal. */
const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || s;

function measure(root: HTMLElement, el: TextElement, mode: 'word' | 'char'): Tok[] {
  const texts = tokenize(docText(el.doc), mode);
  const c = root.getBoundingClientRect();
  const scale = c.width / Math.max(el.w, 1) || 1;
  const out: Tok[] = [];
  root.querySelectorAll<HTMLElement>('[data-tok]').forEach((s) => {
    const r = s.getBoundingClientRect();
    out.push({ t: texts[Number(s.dataset.tok)] ?? s.textContent ?? '', x: el.x + (r.left - c.left) / scale, y: el.y + (r.top - c.top) / scale, h: r.height / scale });
  });
  return out;
}

function TokenMorph({ from, to, mode, ms, theme, node }: { from: TextElement; to: TextElement; mode: 'word' | 'char'; ms: number; theme: Theme; node: ReactNode }) {
  const [plan, setPlan] = useState<TokPlan | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = root.current;
    if (!host) return;
    const o = host.querySelector<HTMLElement>('[data-morph-measure="old"]');
    const n = host.querySelector<HTMLElement>('[data-morph-measure="new"]');
    if (!o || !n) return;
    const oldT = measure(o, from, mode);
    const newT = measure(n, to, mode);
    setPlan({ oldT, newT, pairs: lcsPairs(oldT.map((t) => key(t.t)), newT.map((t) => key(t.t))) });
  }, [from, to, mode]);
  const p = useProgress(ms, !!plan);
  if (p >= 1 && plan) return <>{node}</>;
  const op = L(from.opacity, to.opacity, p);
  const fill = mix(from.fill ? resolveColor(from.fill, theme) : 'transparent', to.fill ? resolveColor(to.fill, theme) : 'transparent', p);
  const size = L(from.style.size, to.style.size, p);
  const color = mix(resolveColor(from.style.color, theme), resolveColor(to.style.color, theme), p);
  const tok = (key: string, t: Tok, x: number, y: number, h: number, fs: number, opacity: number, st: TextStyle) => (
    <span key={key} style={{ position: 'absolute', left: x, top: y, whiteSpace: 'pre', lineHeight: `${h}px`, ...textCss(st, theme), fontSize: fs, color, opacity, textAlign: 'left' } as CSSProperties}>
      {t.t}
    </span>
  );
  const matchedOld = new Set(plan?.pairs.map((q) => q[0]));
  const matchedNew = new Set(plan?.pairs.map((q) => q[1]));
  return (
    <>
      <div ref={root}>
        {!plan && (
          <>
            <MeasureText el={from} mode={mode} side="old" theme={theme} />
            <MeasureText el={to} mode={mode} side="new" theme={theme} />
          </>
        )}
        {(from.fill || to.fill) && <div style={{ position: 'absolute', left: L(from.x, to.x, p), top: L(from.y, to.y, p), width: L(from.w, to.w, p), height: Math.max(L(from.h, to.h, p), 1), background: fill, opacity: op }} />}
        {plan && (
          <div style={{ opacity: op }}>
            {plan.oldT.map((t, i) => !matchedOld.has(i) && tok(`o${i}`, t, t.x, t.y, t.h, from.style.size, 1 - p, from.style))}
            {plan.pairs.map(([i, j]) => {
              const a = plan.oldT[i];
              const b = plan.newT[j];
              return tok(`m${j}`, b, L(a.x, b.x, p), L(a.y, b.y, p), L(a.h, b.h, p), size, 1, to.style);
            })}
            {plan.newT.map((t, j) => !matchedNew.has(j) && tok(`n${j}`, t, t.x, t.y, t.h, to.style.size, p, to.style))}
          </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ Paar */

export interface MorphBoxProps {
  pair: MorphPair;
  theme: Theme;
  ms: number;
  textMode: 'object' | 'word' | 'char';
  /** Normal gezeichnetes Endobjekt – wird nach der Bewegung gezeigt. */
  node: ReactNode;
}

const sameText = (a: TextElement, b: TextElement) => JSON.stringify(a.doc) === JSON.stringify(b.doc);

export function MorphBox({ pair, theme, ms, textMode, node }: MorphBoxProps) {
  const { from, to } = pair;
  if (from.type === 'text' && to.type === 'text' && textMode !== 'object' && !sameText(from, to) && !from.rotation && !to.rotation) {
    return <TokenMorph from={from} to={to} mode={textMode} ms={ms} theme={theme} node={node} />;
  }
  return <BoxMorph from={from} to={to} ms={ms} theme={theme} node={node} />;
}

function BoxMorph({ from, to, ms, theme, node }: { from: SlideElement; to: SlideElement; ms: number; theme: Theme; node: ReactNode }) {
  const p = useProgress(ms, true);
  if (p >= 1) return <>{node}</>;
  const w = Math.max(L(from.w, to.w, p), 0);
  const h = Math.max(L(Math.max(from.h, 1), Math.max(to.h, 1), p), 1);
  const style: CSSProperties = {
    position: 'absolute',
    left: L(from.x, to.x, p),
    top: L(from.y, to.y, p),
    width: w,
    height: h,
    transform: `rotate(${L(nearAngle(from.rotation, to.rotation), to.rotation, p)}deg)`,
    opacity: L(from.opacity, to.opacity, p),
  };
  let body: ReactNode;
  if (from.type === 'shape' && to.type === 'shape' && (from.shape === to.shape || (from.shape !== 'line' && to.shape !== 'line'))) {
    body = (
      <>
        <MorphShape from={from} to={to} w={w} h={h} p={p} theme={theme} />
        <ShapeTexts from={from} to={to} p={p} theme={theme} />
      </>
    );
  } else if (from.type === 'text' && to.type === 'text') {
    body = (
      <div className="ps-text-frame" style={{ background: mix(from.fill ? resolveColor(from.fill, theme) : 'transparent', to.fill ? resolveColor(to.fill, theme) : 'transparent', p) }}>
        <TextFrames a={{ doc: from.doc, style: from.style }} b={{ doc: to.doc, style: to.style }} p={p} theme={theme} />
      </div>
    );
  } else if (from.type === 'image' && to.type === 'image') {
    const radius = L(from.radius, to.radius, p);
    body =
      from.src === to.src ? (
        <ImageSide el={to} radius={radius} />
      ) : (
        <>
          <div className="ps-fill-abs"><ImageSide el={from} radius={radius} /></div>
          <div className="ps-fill-abs" style={{ opacity: p }}><ImageSide el={to} radius={radius} /></div>
        </>
      );
  } else {
    // Objektart wechselt: beide Inhalte im bewegten Rahmen überblenden.
    const textual = from.type === 'text' || to.type === 'text';
    body = (
      <>
        <div className="ps-fill-abs" style={{ opacity: textual ? 1 - p : 1 }}>
          <SideView el={from} w={w} h={h} theme={theme} />
        </div>
        <div className="ps-fill-abs" style={{ opacity: p }}>
          <SideView el={to} w={w} h={h} theme={theme} />
        </div>
      </>
    );
  }
  return (
    <div className="ps-el pp-morph" style={style}>
      {body}
    </div>
  );
}

function ShapeTexts({ from, to, p, theme }: { from: ShapeElement; to: ShapeElement; p: number; theme: Theme }) {
  const a = hasDoc(from) ? { doc: from.doc!, style: from.style! } : undefined;
  const b = hasDoc(to) ? { doc: to.doc!, style: to.style! } : undefined;
  if (!a && !b) return null;
  return <TextFrames a={a} b={b} p={p} theme={theme} shapeText />;
}
