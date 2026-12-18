import type { DebugDoc } from '../debugDocs';
import { debugPage, p } from '../kit';

const doc: DebugDoc = {
  key: 'ki-antwort',
  title: 'Debug: Frage beantworten (KI)',
  blocks: ['aiAnswer'],
  doc: debugPage('Nur in der Desktop-App: Cursor in die Frage-Zeile, dann „/Frage beantworten“.', p('Was ist der Unterschied zwischen TCP und UDP?')),
};
export default doc;
