import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';
import { sampleItems } from '@/blocks/diagram/DiagramNode';

const doc: DebugDoc = {
  key: 'diagramme',
  title: 'Debug: Ablauf, Balken & Kreislauf',
  blocks: ['steps', 'bars', 'cycle'],
  doc: debugPage(
    'Einträge ändern, hinzufügen, entfernen; Lernmodus und Export.',
    ...(['steps', 'timeline', 'bars', 'cycle'] as const).map((kind) => block('diagram', { kind, items: sampleItems[kind] })),
  ),
};
export default doc;
