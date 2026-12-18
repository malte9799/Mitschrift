import type { Deck } from '../model';

export interface DeckPresentationProps {
  deck: Deck;
  /** Startfolie (Index in `deck.slides`, übersprungene Folien eingeschlossen). */
  startAt: number;
  onClose: () => void;
  /** Mit Referentenansicht starten. */
  presenter?: boolean;
  /** Meldet die aktuelle Folie (Index), z. B. damit der Editor danach dort steht. */
  onSlideChange?: (index: number) => void;
}

/** Vorführen einer Präsentation im Vollbild (Platzhalter – wird vom Vorführ-Agenten ersetzt). */
export function DeckPresentation({ onClose }: DeckPresentationProps) {
  return (
    <div className="pp-root" onClick={onClose}>
      Vorführen kommt hier hin.
    </div>
  );
}
