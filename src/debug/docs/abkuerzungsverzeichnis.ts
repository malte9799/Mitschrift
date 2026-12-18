import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'abkuerzungsverzeichnis',
  title: 'Debug: Abkürzungsverzeichnis',
  blocks: ['glossaryList'],
  doc: debugPage(
    'Umfang „diese Notiz“ / „alle“ in der Optionsleiste wechseln.',
    p('Das Domain Name System (DNS) übersetzt Namen. Der DNS-Server nutzt UDP.'),
    block('glossaryList', { scope: 'all' }),
  ),
};
export default doc;
