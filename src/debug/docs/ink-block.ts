import type { DebugDoc } from '../debugDocs';
import { debugPage } from '../kit';
import { inkToJSON } from '@/blocks/ink/model';
import { inkDebugPages } from './ink';

const doc: DebugDoc = {
  key: 'ink-block',
  title: 'Debug: Handschrift-Block',
  blocks: ['ink'],
  doc: debugPage(
    'Vorschau umblättern (zwei Seiten), „Bearbeiten“ öffnet das Vollbild: schreiben, Seite wechseln, „Fertig“ oder Esc schließt. Mit Lasso-Auswahl bricht Esc nur die Auswahl ab.',
    inkToJSON({ pages: inkDebugPages }) as unknown as object,
  ),
};
export default doc;
