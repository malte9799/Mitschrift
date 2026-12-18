import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';
import { emptyScene } from '@/blocks/whiteboard/WhiteboardNode';

const doc: DebugDoc = {
  key: 'whiteboard',
  title: 'Debug: Whiteboard',
  blocks: ['whiteboard'],
  doc: debugPage('Öffnen, zeichnen, schließen; Vorschau in Hell und Dunkel.', block('whiteboard', { scene: emptyScene })),
};
export default doc;
