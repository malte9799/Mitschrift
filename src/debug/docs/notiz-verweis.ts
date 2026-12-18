import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'notiz-verweis',
  title: 'Debug: Notiz als Zeile & Karte',
  blocks: ['noteRow', 'noteCard'],
  doc: (ids) =>
    debugPage(
      'Klick öffnet die Notiz; in der Optionsleiste zwischen Zeile und Karte wechseln.',
      block('noteBlock', { id: ids.listen, title: 'Debug: Listen & Aufgaben', view: 'row' }),
      block('noteBlock', { id: ids.tabelle, title: 'Debug: Tabelle', view: 'card' }),
    ),
};
export default doc;
