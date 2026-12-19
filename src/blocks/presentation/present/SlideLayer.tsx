/** Eine Folienebene beim Vorführen: Aufbauten und „Magisch bewegen“ über `wrapElement`. */
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { motion, useIsPresent, type Variants } from 'motion/react';
import { SlideView } from '../render/SlideView';
import type { Aspect, Direction, SlideData, SlideElement, Theme } from '../model';
import { stepIndexOf, stepTimings } from './playback';
import { buildSteps, slideWidth, SLIDE_H } from '../model';
import type { TransitionCtx } from './transitions';
import { MorphBox } from './MorphLayer';
import type { MorphPlan } from './morph';

const EASE = [0.4, 0, 0.2, 1] as const;
const FLY = 220;

function variantsFor(el: SlideElement, W: number): Variants {
  const b = el.build!;
  const d: Direction = b.direction ?? 'left';
  const h = Math.max(el.h, 1);
  const shown: Record<string, string | number> = { opacity: 1, x: 0, y: 0, scale: 1 };
  let hidden: Record<string, string | number> = { opacity: 0 };
  if (b.effect === 'fly') {
    // Bewegungsrichtung: „left“ = fliegt von rechts nach links herein.
    hidden = { opacity: 0, ...{ left: { x: FLY, y: 0 }, right: { x: -FLY, y: 0 }, up: { x: 0, y: FLY }, down: { x: 0, y: -FLY } }[d] };
  } else if (b.effect === 'zoom') {
    hidden = { opacity: 0, scale: 0.6 };
  } else if (b.effect === 'wipe') {
    const t = el.y;
    const l = el.x;
    const r = W - el.x - el.w;
    const bt = SLIDE_H - el.y - h;
    shown.clipPath = 'inset(0px 0px 0px 0px)';
    const px = (a: number, b2: number, c: number, e: number) => `inset(${a}px ${b2}px ${c}px ${e}px)`;
    hidden = {
      opacity: 1,
      clipPath: { left: px(t, 0, bt, l + el.w), right: px(t, r + el.w, bt, 0), up: px(t + h, 0, 0, 0), down: px(0, 0, bt + h, 0) }[d],
    };
    // Rahmen-Insets relativ zur ganzen Folie: Wischrichtung links/rechts begrenzt auf die Elementhöhe.
    shown.clipPath = 'inset(0px 0px 0px 0px)';
  }
  return { hidden: { ...shown, ...hidden }, shown };
}

function BuildBox({ el, W, visible, begin, children }: { el: SlideElement; W: number; visible: boolean; begin: number; children: ReactNode }) {
  const b = el.build!;
  const variants = useMemo(() => variantsFor(el, W), [el, W]);
  const dur = b.effect === 'appear' ? 0 : b.duration / 1000;
  return (
    <motion.div
      className="pp-fill"
      variants={variants}
      initial={visible ? 'shown' : 'hidden'}
      animate={visible ? 'shown' : 'hidden'}
      transition={visible ? { duration: dur, delay: begin / 1000, ease: EASE } : { duration: 0.12 }}
      style={{ transformOrigin: `${el.x + el.w / 2}px ${el.y + Math.max(el.h, 1) / 2}px`, pointerEvents: 'none' }}
    >
      {children}
    </motion.div>
  );
}

/** Aktueller Übergang – erreicht auch Ebenen, die gerade ausblenden (AnimatePresence friert deren Props ein). */
export const TransitionContext = createContext<TransitionCtx | undefined>(undefined);

export interface SlideLayerProps {
  data: SlideData;
  theme: Theme;
  aspect: Aspect;
  width: number;
  /** Sichtbare Aufbauschritte. */
  step: number;
  /** Ausgangsfolie für „Morphen“ (nur für die eintretende Ebene). */
  magicFrom?: SlideData | null;
  magicMs?: number;
  /** Zuordnung der Objekte alt → neu. */
  plan?: MorphPlan;
  textMode?: 'object' | 'word' | 'char';
  /** Eigener Hintergrund wird erst nach dem Übergang gezeichnet. */
  clearBg?: boolean;
}

export function SlideLayer({ data, theme, aspect, width, step, magicFrom, magicMs = 500, plan, textMode = 'object', clearBg }: SlideLayerProps) {
  const present = useIsPresent();
  const ctx = useContext(TransitionContext);
  const magicOut = !present && ctx?.t.type === 'magic';
  const idx = useMemo(() => stepIndexOf(data), [data]);
  const timings = useMemo(() => {
    const m = new Map<string, number>();
    buildSteps(data).forEach((g) => stepTimings(g).forEach((v, k) => m.set(k, v)));
    return m;
  }, [data]);
  const byNew = useMemo(() => new Map((plan?.pairs ?? []).map((p) => [p.to.id, p])), [plan]);
  const bgChanged = useMemo(() => !!magicFrom && JSON.stringify(magicFrom.background) !== JSON.stringify(data.background), [magicFrom, data.background]);
  const bgOnly = useMemo(() => ({ ...data, elements: [] }), [data]);

  const wrap = useCallback(
    (el: SlideElement, node: ReactNode): ReactNode => {
      if (magicOut) {
        if (ctx!.fromIds?.has(el.id)) return <></>;
        return (
          <motion.div className="pp-fill" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: (ctx!.t.duration / 1000) * 0.6 }}>
            {node}
          </motion.div>
        );
      }
      if (el.build) {
        const k = idx.get(el.id) ?? 0;
        return (
          <BuildBox el={el} W={slideWidth(aspect)} visible={k < step} begin={timings.get(el.id) ?? 0}>
            {node}
          </BuildBox>
        );
      }
      if (magicFrom) {
        const pair = byNew.get(el.id);
        if (pair) return <MorphBox pair={pair} theme={theme} ms={magicMs} textMode={textMode} node={node} />;
        return (
          <motion.div className="pp-fill" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: magicMs / 1000, ease: EASE }}>
            {node}
          </motion.div>
        );
      }
      return undefined;
    },
    [magicOut, ctx, aspect, idx, step, timings, magicFrom, byNew, theme, magicMs, textMode],
  );

  return (
    <div className={`pp-layer-inner${clearBg ? ' is-clear' : ''}`}>
      {magicFrom && clearBg && (
        <motion.div className="pp-fill" initial={{ opacity: bgChanged ? 0 : 1 }} animate={{ opacity: 1 }} transition={{ duration: magicMs / 1000, ease: EASE }}>
          <SlideView data={bgOnly} theme={theme} aspect={aspect} width={width} mode="present" />
        </motion.div>
      )}
      <SlideView data={data} theme={theme} aspect={aspect} width={width} mode="present" wrapElement={wrap} />
    </div>
  );
}
