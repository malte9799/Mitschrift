import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const row = (cell: string, ...texts: string[]) => block('tableRow', undefined, texts.map((text) => block(cell, undefined, [p(text)])));

const doc: DebugDoc = {
  key: 'tabelle',
  title: 'Debug: Tabelle',
  blocks: ['table'],
  doc: debugPage(
    'Zeilen/Spalten einfügen und löschen, Tabelle als Ganzes markieren.',
    block('table', undefined, [
      row('tableHeader', 'Protokoll', 'Art'),
      row('tableCell', 'TCP', 'verbindungsorientiert'),
      row('tableCell', 'UDP', 'verbindungslos'),
    ]),
  ),
};
export default doc;
