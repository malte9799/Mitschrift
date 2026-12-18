import type { DebugDoc } from '../debugDocs';
import { block, debugPage, h, p } from '../kit';

const doc: DebugDoc = {
  key: 'inhaltsverzeichnis',
  title: 'Debug: Inhaltsverzeichnis',
  blocks: ['toc'],
  doc: debugPage(
    'Überschriften ändern, auf Einträge klicken.',
    block('toc', { depth: 3 }),
    h('Kapitel'),
    p('Text.'),
    h('Unterkapitel', 3),
    p('Text.'),
    h('Zweites Kapitel'),
  ),
};
export default doc;
