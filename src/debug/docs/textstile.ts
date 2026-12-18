import type { DebugDoc } from '../debugDocs';
import { debugPage, h, p } from '../kit';

const doc: DebugDoc = {
  key: 'textstile',
  title: 'Debug: Textstile',
  blocks: ['heading1', 'heading2', 'heading3', 'strong', 'paragraph', 'caption'],
  doc: debugPage(
    'Zeilen über „/“ oder den Format-Reiter in einen anderen Stil wandeln.',
    h('Überschrift 1', 1),
    h('Überschrift 2', 2),
    h('Überschrift 3', 3),
    { ...p('Fetter Absatz (Stil „Fett“).'), attrs: { variant: 'strong' } },
    p('Normaler Text.'),
    { ...p('Beschriftung, klein und zurückhaltend.'), attrs: { variant: 'caption' } },
  ),
};
export default doc;
