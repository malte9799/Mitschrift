import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'toggle',
  title: 'Debug: Toggle-Liste',
  blocks: ['toggle'],
  doc: debugPage(
    'Auf- und zuklappen; im Lernmodus startet der Block zugeklappt.',
    block('toggleBlock', { summary: 'Was ist die Hauptstadt von Australien?', open: false }, [p('Canberra.')]),
  ),
};
export default doc;
