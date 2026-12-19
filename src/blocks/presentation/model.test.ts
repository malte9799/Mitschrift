import { describe, expect, it } from 'vitest';
import {
  LAYOUTS,
  SLIDE_H,
  buildSteps,
  createShapeElement,
  createSlide,
  deckFromContent,
  deckFromJSON,
  deckMarkdown,
  deckText,
  deckToJSON,
  isPresentationContent,
  newDeck,
  presentationNoteContent,
  slideTitle,
  slideWidth,
  snapBox,
  type Deck,
} from './model';

describe('createSlide', () => {
  it('legt je Layout-Platzhalter ein Textfeld an', () => {
    for (const l of LAYOUTS) {
      const s = createSlide(l.id, '16:9');
      const texts = s.data.elements.filter((e) => e.type === 'text');
      expect(texts).toHaveLength(l.placeholders.length);
      expect(s.data.elements.some((e) => e.type === 'image')).toBe(!!l.image);
    }
  });

  it('setzt Startwerte und rechnet in Folien-Einheiten', () => {
    const s = createSlide('title', '4:3', { 0: 'Hallo' });
    const first = s.data.elements[0];
    expect(first.x + first.w).toBeLessThanOrEqual(slideWidth('4:3'));
    expect(first.y + first.h).toBeLessThanOrEqual(SLIDE_H);
    expect(slideTitle(s.data)).toBe('Hallo');
  });
});

describe('Datenmodell', () => {
  const deck: Deck = { theme: 'dunkel', aspect: '4:3', slides: [createSlide('title', '4:3', { 0: 'A' }), createSlide('titleContent', '4:3', { 0: 'B', 1: 'Text' })] };

  it('übersteht deckToJSON/deckFromJSON', () => {
    const back = deckFromJSON(JSON.parse(JSON.stringify(deckToJSON(deck))));
    expect(back.theme).toBe('dunkel');
    expect(back.aspect).toBe('4:3');
    expect(back.slides.map((s) => s.id)).toEqual(deck.slides.map((s) => s.id));
    expect(back.slides[1].data.elements).toEqual(deck.slides[1].data.elements);
  });

  it('ergänzt fehlende Felder und IDs', () => {
    const d = deckFromJSON({ type: 'presentation', content: [{ type: 'presentationSlide' }] });
    expect(d.slides).toHaveLength(1);
    expect(d.slides[0].id).toBeTruthy();
    expect(d.slides[0].data.elements).toEqual([]);
    expect(d.aspect).toBe('16:9');
  });

  it('erkennt Präsentationsnotizen', () => {
    expect(isPresentationContent(presentationNoteContent())).toBe(true);
    const withEmpty = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }, deckToJSON(newDeck()), { type: 'paragraph' }] });
    expect(isPresentationContent(withEmpty)).toBe(true);
    const mixed = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }, deckToJSON(newDeck())] });
    expect(isPresentationContent(mixed)).toBe(false);
    expect(isPresentationContent('')).toBe(false);
    expect(isPresentationContent('{kaputt "presentation"')).toBe(false);
    expect(deckFromContent(presentationNoteContent('Titel'))?.slides).toHaveLength(1);
  });

  it('liefert Text und Markdown', () => {
    deck.slides[1].data.notes = 'Sprechtext';
    expect(deckText(deck)).toContain('Text');
    expect(deckText(deck)).toContain('Sprechtext');
    expect(deckText(deck, false)).not.toContain('Sprechtext');
    const md = deckMarkdown(deck);
    expect(md).toContain('### Folie 1: A');
    expect(md).toContain('### Folie 2: B');
    expect(md).toContain('> Notizen: Sprechtext');
  });
});

describe('snapBox', () => {
  it('rastet an der Folienmitte ein und liefert Hilfslinien', () => {
    const W = slideWidth('16:9');
    const r = snapBox({ x: W / 2 - 100 + 4, y: 100, w: 200, h: 100 }, [], W, 8);
    expect(r.dx).toBe(-4);
    expect(r.guides.x).toContain(W / 2);
  });

  it('rastet an anderen Elementen ein und lässt Fernes in Ruhe', () => {
    const other = { x: 500, y: 500, w: 100, h: 100 };
    const near = snapBox({ x: 503, y: 300, w: 50, h: 50 }, [other], 1920, 8);
    expect(near.dx).toBe(-3);
    const far = snapBox({ x: 700, y: 300, w: 50, h: 50 }, [other], 1920, 8);
    expect(far.dx).toBe(0);
    expect(far.dy).toBe(0);
  });
});

describe('buildSteps', () => {
  it('bildet Schritte: jeder Klick beginnt einen neuen', () => {
    const s = createSlide('blank', '16:9');
    const mk = (order: number, trigger: 'click' | 'with' | 'after') => {
      const e = createShapeElement('rect', '16:9');
      e.build = { effect: 'fade', trigger, duration: 300, delay: 0, order };
      return e;
    };
    const [a, b, c, d] = [mk(1, 'click'), mk(2, 'with'), mk(3, 'click'), mk(4, 'after')];
    s.data.elements = [d, createShapeElement('rect', '16:9'), c, b, a];
    const steps = buildSteps(s.data);
    expect(steps.map((st) => st.map((e) => e.id))).toEqual([[a.id, b.id], [c.id, d.id]]);
  });

  it('ohne Aufbauten keine Schritte', () => {
    expect(buildSteps(createSlide('title', '16:9').data)).toEqual([]);
  });
});
