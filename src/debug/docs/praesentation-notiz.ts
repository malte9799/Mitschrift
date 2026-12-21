import type { DebugDoc } from '../debugDocs';
import { createSlide, deckToJSON, type Deck } from '@/blocks/presentation/model';

const aspect = '16:9' as const;

/** Eine echte Präsentationsnotiz (nur ein Präsentations-Block): Ziel der verknüpften Karte im Debug-Dokument „Präsentation“. */
const deck: Deck = {
  theme: 'papier',
  aspect,
  slides: [createSlide('title', aspect, { 0: 'Verknüpfte Präsentation', 1: 'Wird live in anderen Notizen gezeigt' }), createSlide('titleContent', aspect, { 0: 'Zweite Folie', 1: 'Änderungen hier erscheinen in der Karte' })],
};

const doc: DebugDoc = {
  key: 'praesentation-notiz',
  title: 'Debug: Präsentationsnotiz',
  doc: { type: 'doc', content: [deckToJSON(deck)] },
};
export default doc;
