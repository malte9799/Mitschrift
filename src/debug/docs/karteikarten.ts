import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'karteikarten',
  title: 'Debug: Karteikarten',
  blocks: ['flashcards'],
  doc: debugPage(
    'Karten anlegen; im Lernmodus drehen, „Gewusst“/„Nochmal“; unter „Lernen“ wiederholen.',
    block('flashcards', { cards: [{ front: 'ATP', back: 'Energieträger der Zelle' }, { front: 'DNA', back: 'Erbinformation' }] }),
  ),
};
export default doc;
