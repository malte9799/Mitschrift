import type { DebugDoc } from '../debugDocs';
import { block, debugPage, li, p } from '../kit';

const doc: DebugDoc = {
  key: 'listen',
  title: 'Debug: Listen & Aufgaben',
  blocks: ['bulletList', 'numberedList', 'taskList'],
  doc: debugPage(
    'Enter, ⇥ / ⇧⇥ zum Einrücken, Aufgaben abhaken und ein Fälligkeitsdatum setzen.',
    block('bulletList', undefined, [li('Aufzählung'), li('Zweiter Punkt')]),
    block('orderedList', { start: 1 }, [li('Erstens'), li('Zweitens')]),
    block('taskList', undefined, [block('taskItem', { checked: false }, [p('Offen')]), block('taskItem', { checked: true }, [p('Erledigt')])]),
  ),
};
export default doc;
