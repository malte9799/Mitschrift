/**
 * Folienübergänge als motion-Varianten. `direction` meint die Bewegungsrichtung
 * („left“ = Inhalt bewegt sich nach links, die neue Folie kommt von rechts).
 */
import type { Variants } from 'motion/react';
import type { Direction, SlideData, Transition } from '../model';
import type { MorphPlan } from './morph';

/** Wird als `custom` an AnimatePresence und die Ebene gereicht. */
export interface TransitionCtx {
  /** Wirksamer Übergang (bereits für Rückwärts/reduzierte Bewegung angepasst). */
  t: Transition;
  /** Zuordnung der Objekte für „Morphen“ (nur bei `magic`). */
  plan?: MorphPlan;
  /** IDs der alten Objekte, die in ein neues übergehen (werden auf der alten Ebene nicht gezeichnet). */
  fromIds?: ReadonlySet<string>;
}

const EASE = [0.4, 0, 0.2, 1] as const;
const HOLD = { opacity: 0.999 };

const OFFSET: Record<Direction, { x: string; y: string }> = {
  left: { x: '100%', y: '0%' },
  right: { x: '-100%', y: '0%' },
  up: { x: '0%', y: '100%' },
  down: { x: '0%', y: '-100%' },
};
const OUT: Record<Direction, { x: string; y: string }> = {
  left: { x: '-100%', y: '0%' },
  right: { x: '100%', y: '0%' },
  up: { x: '0%', y: '-100%' },
  down: { x: '0%', y: '100%' },
};
const CLIP: Record<Direction, string> = {
  left: 'inset(0 0 0 100%)',
  right: 'inset(0 100% 0 0)',
  up: 'inset(100% 0 0 0)',
  down: 'inset(0 0 100% 0)',
};

/** Übergang für den Wechsel `from` → `to`. Rückwärts: Übergang der verlassenen Folie, umgekehrt. */
export function effectiveTransition(from: SlideData | null, to: SlideData, back: boolean, reduced: boolean, opposite: (d: Direction) => Direction): Transition {
  const src = back ? from?.transition : to.transition;
  const t = src ?? to.transition;
  const base: Transition = back ? { ...t, direction: opposite(t.direction) } : t;
  if (reduced && base.type !== 'none') return { ...base, type: 'fade', duration: Math.min(base.duration, 300) };
  return base;
}

const sec = (t: Transition) => Math.max(0, t.duration) / 1000;

export const layerVariants: Variants = {
  enter: (c: TransitionCtx) => {
    const { type, direction } = c.t;
    switch (type) {
      case 'fade':
        return { opacity: 0 };
      case 'slide':
      case 'push':
        return OFFSET[direction];
      case 'zoom':
        return { opacity: 0, scale: 0.82 };
      case 'wipe':
        return { clipPath: CLIP[direction] };
      case 'magic':
        return { opacity: 1 };
      default:
        return { opacity: 1 };
    }
  },
  center: (c: TransitionCtx) => ({
    opacity: 1,
    x: '0%',
    y: '0%',
    scale: 1,
    clipPath: 'inset(0 0 0 0)',
    transition: c.t.type === 'none' ? { duration: 0 } : { duration: sec(c.t), ease: EASE },
  }),
  exit: (c: TransitionCtx) => {
    const { type, direction } = c.t;
    const transition = type === 'none' ? { duration: 0 } : { duration: sec(c.t), ease: EASE };
    switch (type) {
      case 'push':
        return { ...OUT[direction], transition };
      case 'zoom':
        return { ...HOLD, scale: 1.12, transition };
      default:
        return { ...HOLD, transition };
    }
  },
};
