/** Eine Folienebene beim Vorführen: Aufbauten und „Magisch bewegen“ über `wrapElement`. */
import { useCallback, useMemo, type ReactNode } from 'react';
import { motion, useIsPresent, usePresenceData, type Variants } from 'motion/react';
import { SlideView, ElementView } from '../render/SlideView';
import type { Aspect, Direction, SlideData, SlideElement, Theme } from '../model';
import { stepIndexOf, stepTimings } from './playback';
import { buildSteps, slideWidth, SLIDE_H } from '../model';
import type { TransitionCtx } from './transitions';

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

const SKIP_KEYS = new Set(['x', 'y', 'w', 'h', 'rotation', 'opacity', 'build', 'locked']);
const look = (el: SlideElement) => JSON.stringify(el, (k, v) => (SKIP_KEYS.has(k) ? undefined : v));

/** Kürzester Drehweg zu `to`. */
const nearAngle = (from: number, to: number) => to + ((((from - to) % 360) + 540) % 360) - 180;

function MagicBox({ el, from, theme, ms }: { el: SlideElement; from: SlideElement | undefined; theme: Theme; ms: number }) {
  const norm = useMemo(() => ({ ...el, x: 0, y: 0, rotation: 0, opacity: 1 }) as SlideElement, [el]);
  const old = useMemo(() => (from ? ({ ...from, x: 0, y: 0, w: el.w, h: el.h, rotation: 0, opacity: 1 } as SlideElement) : null), [from, el.w, el.h]);
  const tr = { duration: ms / 1000, ease: EASE };
  if (!from) {
    return (
      <motion.div className="pp-fill" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={tr}>
        <ElementView el={el} theme={theme} mode="present" />
      </motion.div>
    );
  }
  const h = Math.max(el.h, 1);
  const crossfade = old && look(from) !== look(el);
  return (
    <motion.div
      className="pp-magic"
      style={{ position: 'absolute', left: el.x, top: el.y, width: el.w, height: h, transformOrigin: '50% 50%' }}
      initial={{
        x: from.x + from.w / 2 - (el.x + el.w / 2),
        y: from.y + Math.max(from.h, 1) / 2 - (el.y + h / 2),
        scaleX: from.w / Math.max(el.w, 1),
        scaleY: Math.max(from.h, 1) / h,
        rotate: nearAngle(from.rotation, el.rotation),
        opacity: from.opacity,
      }}
      animate={{ x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: el.rotation, opacity: el.opacity }}
      transition={tr}
    >
      {crossfade && (
        <motion.div className="pp-fill" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={tr}>
          <ElementView el={old} theme={theme} mode="present" />
        </motion.div>
      )}
      {crossfade ? (
        <motion.div className="pp-fill" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={tr}>
          <ElementView el={norm} theme={theme} mode="present" />
        </motion.div>
      ) : (
        <ElementView el={norm} theme={theme} mode="present" />
      )}
    </motion.div>
  );
}

export interface SlideLayerProps {
  data: SlideData;
  theme: Theme;
  aspect: Aspect;
  width: number;
  /** Sichtbare Aufbauschritte. */
  step: number;
  /** Ausgangsfolie für „Magisch bewegen“ (nur für die eintretende Ebene). */
  magicFrom?: SlideData | null;
  magicMs?: number;
  /** Eigener Hintergrund wird erst nach dem Übergang gezeichnet. */
  clearBg?: boolean;
}

export function SlideLayer({ data, theme, aspect, width, step, magicFrom, magicMs = 500, clearBg }: SlideLayerProps) {
  const present = useIsPresent();
  const ctx = usePresenceData() as TransitionCtx | undefined;
  const magicOut = !present && ctx?.t.type === 'magic';
  const idx = useMemo(() => stepIndexOf(data), [data]);
  const timings = useMemo(() => {
    const m = new Map<string, number>();
    buildSteps(data).forEach((g) => stepTimings(g).forEach((v, k) => m.set(k, v)));
    return m;
  }, [data]);
  const fromEls = useMemo(() => new Map((magicFrom?.elements ?? []).map((e) => [e.id, e])), [magicFrom]);

  const wrap = useCallback(
    (el: SlideElement, node: ReactNode): ReactNode => {
      if (magicOut) {
        if (ctx!.toIds.has(el.id)) return null;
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
      if (magicFrom) return <MagicBox el={el} from={fromEls.get(el.id)} theme={theme} ms={magicMs} />;
      return undefined;
    },
    [magicOut, ctx, aspect, idx, step, timings, magicFrom, fromEls, theme, magicMs],
  );

  return (
    <div className={`pp-layer-inner${clearBg ? ' is-clear' : ''}`}>
      <SlideView data={data} theme={theme} aspect={aspect} width={width} mode="present" wrapElement={wrap} />
    </div>
  );
}
