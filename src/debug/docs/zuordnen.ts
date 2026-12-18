import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'zuordnen',
  title: 'Debug: Zuordnen',
  blocks: ['matching'],
  doc: debugPage(
    'Im Lernmodus Antworten zuordnen und „Prüfen“.',
    block('matching', { pairs: [{ left: '1949', right: 'Gründung der BRD' }, { left: '1961', right: 'Mauerbau' }, { left: '1989', right: 'Mauerfall' }] }),
  ),
};
export default doc;
