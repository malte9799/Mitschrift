import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'reihenfolge',
  title: 'Debug: Reihenfolge',
  blocks: ['ordering'],
  doc: debugPage(
    'Im Lernmodus mit den Pfeilen sortieren und „Prüfen“.',
    block('ordering', { question: 'Phasen der Mitose', items: ['Prophase', 'Metaphase', 'Anaphase', 'Telophase'] }),
  ),
};
export default doc;
