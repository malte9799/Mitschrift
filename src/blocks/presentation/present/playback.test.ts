import { describe, expect, it } from 'vitest';
import { createSlide } from '../model';
import type { Build, SlideData } from '../model';
import { autoSteps, enter, firstState, hiddenAt, jumpTo, lastState, nextState, playable, prevState, stepTimings } from './playback';

const b = (trigger: Build['trigger'], order: number, duration = 500, delay = 0): Build => ({ effect: 'fade', trigger, duration, delay, order });

function slide(opts: { skip?: boolean; builds?: Build['trigger'][] } = {}): { data: SlideData } {
  const s = createSlide('titleContent', '16:9', { 0: 'A', 1: 'B' });
  s.data.skip = !!opts.skip;
  opts.builds?.forEach((t, i) => {
    s.data.elements[i % s.data.elements.length].build = b(t, i);
  });
  return s;
}

describe('playback', () => {
  it('überspringt Folien vor und zurück', () => {
    const slides = [slide(), slide({ skip: true }), slide()];
    expect(playable(slides)).toEqual([0, 2]);
    expect(nextState(slides, { index: 0, step: 0 })).toEqual({ index: 2, step: 0 });
    expect(prevState(slides, { index: 2, step: 0 })).toEqual({ index: 0, step: 0 });
    expect(nextState(slides, { index: 2, step: 0 })).toBeNull();
    expect(prevState(slides, { index: 0, step: 0 })).toBeNull();
  });

  it('alle übersprungen → alle zählen', () => {
    const slides = [slide({ skip: true }), slide({ skip: true })];
    expect(playable(slides)).toEqual([0, 1]);
  });

  it('Aufbauschritte vor dem Folienwechsel', () => {
    const slides = [slide({ builds: ['click', 'click'] }), slide()];
    expect(enter(slides, 0, false).step).toBe(0);
    expect(nextState(slides, { index: 0, step: 0 })).toEqual({ index: 0, step: 1 });
    expect(nextState(slides, { index: 0, step: 2 })).toEqual({ index: 1, step: 0 });
    // zurück auf eine Folie: vollständig aufgebaut
    expect(prevState(slides, { index: 1, step: 0 })).toEqual({ index: 0, step: 2 });
    expect(prevState(slides, { index: 0, step: 2 })).toEqual({ index: 0, step: 1 });
  });

  it('Auto-Schritt läuft beim Betreten und wird beim Zurückgehen nicht einzeln zurückgenommen', () => {
    const slides = [slide(), slide({ builds: ['with', 'click'] })];
    expect(autoSteps(slides[1].data)).toBe(1);
    expect(nextState(slides, { index: 0, step: 0 })).toEqual({ index: 1, step: 1 });
    expect(prevState(slides, { index: 1, step: 1 })).toEqual({ index: 0, step: 0 });
    expect(prevState(slides, { index: 1, step: 2 })).toEqual({ index: 1, step: 1 });
  });

  it('Sprung, Anfang, Ende', () => {
    const slides = [slide({ skip: true }), slide(), slide({ builds: ['click'] }), slide({ skip: true })];
    expect(jumpTo(slides, 99).index).toBe(3);
    expect(jumpTo(slides, 0).index).toBe(0);
    expect(firstState(slides).index).toBe(1);
    expect(lastState(slides)).toEqual({ index: 2, step: 1 });
  });

  it('hiddenAt blendet noch nicht gezeigte Elemente aus', () => {
    const s = slide({ builds: ['click', 'click'] });
    expect(hiddenAt(s.data, 0).size).toBe(2);
    expect(hiddenAt(s.data, 1).size).toBe(1);
    expect(hiddenAt(s.data, 2).size).toBe(0);
  });

  it('Zeitplan: mit = gleichzeitig, nach = nach Ende', () => {
    const s = slide();
    const [a, c] = s.data.elements;
    a.build = b('click', 0, 400, 100);
    c.build = b('after', 1, 300, 50);
    const t = stepTimings([a, c]);
    expect(t.get(a.id)).toBe(100);
    expect(t.get(c.id)).toBe(500 + 50);
    c.build = b('with', 1, 300, 50);
    expect(stepTimings([a, c]).get(c.id)).toBe(50);
  });
});
