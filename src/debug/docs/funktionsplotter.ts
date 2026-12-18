import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'funktionsplotter',
  title: 'Debug: Funktionsplotter',
  blocks: ['plot'],
  doc: debugPage('Funktionen und Parameter ändern, zoomen, präsentieren.', block('plot', { title: 'Sinus mit Parametern' })),
};
export default doc;
