import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PagerCard } from '@/blocks/workspace/PagerCard';
import { SlideView } from './render/SlideView';
import { slideTitle, themeOf, type Deck } from './model';

interface DeckCardProps {
  deck: Deck;
  /** Gezeigte Folie; wird auf den gültigen Bereich begrenzt. */
  index: number;
  onIndex: (i: number) => void;
  /** Klick auf die Vorschau. */
  onSlideClick: () => void;
  slideLabel: string;
  /** Neben dem Kopf-Abzeichen „Präsentation“ (z. B. Titel der verknüpften Notiz). */
  headExtra?: ReactNode;
  /** Knöpfe rechts im Kopf, nach der Folienzahl. */
  actions?: ReactNode;
}

/** Karte einer Präsentation: Kopf, Vorschau der aktuellen Folie, Blättern – für eingebettete und verknüpfte Präsentationen. */
export function DeckCard({ deck, index, onIndex, onSlideClick, slideLabel, headExtra, actions }: DeckCardProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const count = deck.slides.length;
  const i = Math.max(0, Math.min(index, count - 1));
  const slide = deck.slides[i];
  const theme = themeOf(deck.theme);
  const ratio = deck.aspect === '4:3' ? '4 / 3' : '16 / 9';

  return (
    <PagerCard icon="present" badge="Präsentation" noun={['Folie', 'Folien']} count={count} index={i} onIndex={onIndex} posTitle={slide ? slideTitle(slide.data) || undefined : undefined} headExtra={headExtra} actions={actions}>
      <div className="pb-stage" ref={stageRef} style={{ aspectRatio: ratio }}>
        <button type="button" className="pb-slide" onClick={onSlideClick} aria-label={slideLabel}>
          {width > 0 && slide && <SlideView data={slide.data} theme={theme} aspect={deck.aspect} width={width} mode="thumb" />}
        </button>
      </div>
    </PagerCard>
  );
}
