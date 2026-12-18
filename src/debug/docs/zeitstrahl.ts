import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';
import { sampleEntries } from '@/blocks/timeline/model';

const doc: DebugDoc = {
  key: 'zeitstrahl',
  title: 'Debug: Zeitstrahl',
  blocks: ['timeline'],
  doc: debugPage(
    'Zwischen Achse und Liste wechseln, im Lernmodus Jahreszahlen verdecken.',
    block('timeline', { title: 'Deutsche Geschichte', layout: 'axis', entries: sampleEntries }),
    block('timeline', { layout: 'list', entries: sampleEntries.slice(0, 4) }),
  ),
};
export default doc;
