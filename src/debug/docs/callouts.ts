import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'callouts',
  title: 'Debug: Hinweis-Kästen',
  blocks: ['calloutNote', 'calloutTip', 'calloutImportant', 'calloutWarning', 'calloutCaution'],
  doc: debugPage(
    'Stil in der Optionsleiste wechseln, Text im Kasten bearbeiten.',
    ...['note', 'tip', 'important', 'warning', 'caution'].map((variant) => block('callout', { variant }, [p(`Callout „${variant}“ mit etwas Text.`)])),
  ),
};
export default doc;
