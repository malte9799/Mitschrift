import type { DebugDoc } from '../debugDocs';
import { debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'vorlagen',
  title: 'Debug: Notiz-Vorlagen',
  doc: debugPage(
    'Pfeil neben „Neue Notiz“ in der Seitenleiste, oder Ablage → Neue Notiz aus Vorlage.',
    p('Eigene Vorlage: Ablage → „Als Vorlage verwenden“.'),
  ),
};
export default doc;
