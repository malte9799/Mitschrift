/**
 * Reine Ablauflogik des Vorführens: Folien (mit „Überspringen“) und Aufbauschritte.
 * Zustand = Folie (Index in `deck.slides`) + Zahl der bereits gezeigten Aufbauschritte.
 */
import { buildSteps, type Direction, type SlideData, type SlideElement } from '../model';

export interface PlayState {
  index: number;
  /** Anzahl gezeigter Aufbauschritte (0 … stepCount). */
  step: number;
}

type SlideLike = { data: SlideData };

export const stepCount = (d: SlideData): number => buildSteps(d).length;

/** Schritte, die beim Betreten der Folie von selbst ablaufen (erste Gruppe beginnt mit „mit/nach vorherigem“). */
export function autoSteps(d: SlideData): number {
  const steps = buildSteps(d);
  return steps.length && steps[0][0].build!.trigger !== 'click' ? 1 : 0;
}

/** Folien, die gezeigt werden (ohne übersprungene). Sind alle übersprungen, zählen alle. */
export function playable(slides: SlideLike[]): number[] {
  const ids = slides.map((s, i) => (s.data.skip ? -1 : i)).filter((i) => i >= 0);
  return ids.length ? ids : slides.map((_, i) => i);
}

/** Zustand beim Betreten einer Folie: vorwärts mit Auto-Schritt, rückwärts vollständig aufgebaut. */
export function enter(slides: SlideLike[], index: number, back: boolean): PlayState {
  const d = slides[index].data;
  return { index, step: back ? stepCount(d) : autoSteps(d) };
}

/** Nächster Zustand (Aufbauschritt oder nächste Folie). `null` am Ende. */
export function nextState(slides: SlideLike[], s: PlayState): PlayState | null {
  if (s.step < stepCount(slides[s.index].data)) return { index: s.index, step: s.step + 1 };
  const nxt = playable(slides).find((i) => i > s.index);
  return nxt === undefined ? null : enter(slides, nxt, false);
}

/** Voriger Zustand. `null` am Anfang. */
export function prevState(slides: SlideLike[], s: PlayState): PlayState | null {
  if (s.step > autoSteps(slides[s.index].data)) return { index: s.index, step: s.step - 1 };
  const prv = playable(slides)
    .filter((i) => i < s.index)
    .pop();
  return prv === undefined ? null : enter(slides, prv, true);
}

/** Sprung zu Folie `n` (1-basiert, Foliennummer im Deck). Übersprungene Folien sind erlaubt (explizite Wahl). */
export function jumpTo(slides: SlideLike[], n: number): PlayState {
  return enter(slides, Math.max(0, Math.min(slides.length - 1, n - 1)), false);
}

export const firstState = (slides: SlideLike[]): PlayState => enter(slides, playable(slides)[0], false);
export const lastState = (slides: SlideLike[]): PlayState => {
  const p = playable(slides);
  return enter(slides, p[p.length - 1], true);
};

/** Welche Elemente sind nach `step` Schritten noch unsichtbar? */
export function hiddenAt(d: SlideData, step: number): Set<string> {
  const out = new Set<string>();
  buildSteps(d).forEach((group, k) => {
    if (k >= step) group.forEach((e) => out.add(e.id));
  });
  return out;
}

/** Schritt-Index je Element mit Aufbau. */
export function stepIndexOf(d: SlideData): Map<string, number> {
  const m = new Map<string, number>();
  buildSteps(d).forEach((group, k) => group.forEach((e) => m.set(e.id, k)));
  return m;
}

/**
 * Startzeiten (ms nach Schrittbeginn) je Element einer Gruppe.
 * „mit vorherigem“ startet zugleich, „nach vorherigem“ nach dem Ende des vorherigen; plus eigene Verzögerung.
 */
export function stepTimings(group: SlideElement[]): Map<string, number> {
  const out = new Map<string, number>();
  let prevBase = 0;
  let prevEnd = 0;
  group.forEach((el, i) => {
    const b = el.build!;
    const base = i === 0 ? 0 : b.trigger === 'after' ? prevEnd : prevBase;
    const begin = base + b.delay;
    out.set(el.id, begin);
    prevBase = base;
    prevEnd = begin + (b.effect === 'appear' ? 0 : b.duration);
  });
  return out;
}

export const opposite = (d: Direction): Direction => ({ left: 'right', right: 'left', up: 'down', down: 'up' })[d] as Direction;

/** Wie lange ein Schritt insgesamt dauert (für Auto-Schritte). */
export function stepDuration(group: SlideElement[]): number {
  const t = stepTimings(group);
  return Math.max(0, ...group.map((e) => (t.get(e.id) ?? 0) + (e.build!.effect === 'appear' ? 0 : e.build!.duration)));
}
