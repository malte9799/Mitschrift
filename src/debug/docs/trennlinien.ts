import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'trennlinien',
  title: 'Debug: Trennlinien & Seitenumbruch',
  blocks: ['dividerDots', 'dividerDotted', 'divider', 'dividerBold', 'pageBreak'],
  doc: debugPage(
    'Stil in der Optionsleiste wechseln; beim Seitenumbruch Export und Präsentation prüfen.',
    ...['dots', 'dotted', 'regular', 'bold', 'page'].flatMap((variant) => [p(`Trennlinie „${variant}“:`), block('horizontalRule', { variant })]),
    p('Text nach dem Seitenumbruch.'),
  ),
};
export default doc;
