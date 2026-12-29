import type { DebugDoc } from '../debugDocs';
import { block, debugPage, li, p } from '../kit';

const doc: DebugDoc = {
  key: 'listen',
  title: 'Debug: Listen & Aufgaben',
  version: 3,
  blocks: ['bulletList', 'numberedList', 'taskList'],
  doc: debugPage(
    'Enter, ⇥ / ⇧⇥ zum Einrücken, Aufgaben abhaken (ein Klick, auch aus einer anderen Zeile heraus), über mehrere Kästchen ziehen (runter, hoch, zurück, Esc, ⌘Z; Mac-App/Android: Haptik-Tick je geändertem Haken, keiner bei schon passenden Zeilen) und ein Fälligkeitsdatum setzen („Fällig …“ nur unter der Maus und in der Cursor-Zeile, gesetzte Daten immer).',
    block('bulletList', undefined, [li('Aufzählung'), li('Zweiter Punkt')]),
    block('orderedList', { start: 1 }, [li('Erstens'), li('Zweitens')]),
    block('taskList', undefined, [block('taskItem', { checked: false }, [p('Offen')]), block('taskItem', { checked: true }, [p('Erledigt')]), block('taskItem', { checked: false }, [p('Mit Unteraufgabe'), block('taskList', undefined, [block('taskItem', { checked: false }, [p('Unteraufgabe')])])])]),
  ),
};
export default doc;
