import type { Prefs } from '@/app/prefs';

/**
 * Lässt `el` wie den eingestellten Cursor blinken. CSS-Keyframes kennen keine getrennten An-/Aus-Zeiten
 * aus Variablen, darum per Web Animations. `restart` zeigt ihn nach einer Bewegung wieder voll.
 */
export function blinkCaret(el: HTMLElement, p: Pick<Prefs, 'caretOn' | 'caretOff' | 'caretStyle' | 'reduceMotion'>) {
  const total = p.caretOn + p.caretOff;
  // Aus-Zeit 0: der Cursor steht still.
  if (!p.caretOff) return { restart: () => undefined, stop: () => undefined };
  const fade = p.caretStyle === 'fade' && !p.reduceMotion ? Math.min(p.caretOn, p.caretOff, 250) : 0;
  const at = (ms: number, opacity: number) => ({ offset: ms / total, opacity });
  const frames = fade
    ? [at(0, 0), at(fade, 1), at(p.caretOn, 1), at(p.caretOn + fade, 0), at(total, 0)]
    : [at(0, 1), at(p.caretOn, 1), at(p.caretOn, 0), at(total, 0)];
  const animation = el.animate(frames, { duration: total, iterations: Infinity });
  return { restart: () => void (animation.currentTime = fade), stop: () => animation.cancel() };
}
