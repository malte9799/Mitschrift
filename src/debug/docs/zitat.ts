import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'zitat',
  title: 'Debug: Zitat',
  blocks: ['quote'],
  doc: debugPage('Zitat umwandeln (auch mit „>“ am Zeilenanfang) und wieder auflösen.', block('blockquote', undefined, [p('Wissen ist Macht.'), p('— Francis Bacon')])),
};
export default doc;
