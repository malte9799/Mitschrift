import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';
import { sampleMermaid } from '@/blocks/mermaid/MermaidNode';

const doc: DebugDoc = {
  key: 'mermaid',
  title: 'Debug: Mermaid',
  blocks: ['mermaid'],
  doc: debugPage('Code bearbeiten, Fehlerfall tippen, Hell/Dunkel prüfen.', block('mermaid', { code: sampleMermaid })),
};
export default doc;
