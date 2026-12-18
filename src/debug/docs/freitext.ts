import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'freitext',
  title: 'Debug: Freitext',
  blocks: ['freetext'],
  doc: debugPage(
    'Im Lernmodus antworten und „Musterlösung zeigen“.',
    block('freetext', { questions: [{ question: 'Wozu dient ATP?', sample: 'Als Energieträger der Zelle.', keywords: 'Energie, Zelle' }] }),
  ),
};
export default doc;
