import type { DebugDoc } from '../debugDocs';
import { debugPage, p, t } from '../kit';

const doc: DebugDoc = {
  key: 'luecke',
  title: 'Debug: Lückentext',
  blocks: ['cloze'],
  doc: debugPage(
    'Wort markieren und ⇧⌘L; im Lernmodus ausfüllen und „Lösung zeigen“.',
    p('Die Mitochondrien sind das ', t('Kraftwerk', ['cloze']), ' der Zelle.'),
  ),
};
export default doc;
