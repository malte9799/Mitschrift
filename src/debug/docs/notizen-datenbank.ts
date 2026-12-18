import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'notizen-datenbank',
  title: 'Debug: Notizen-Datenbank',
  blocks: ['noteCollection'],
  doc: debugPage('Ansichten wechseln (Tabelle, Board, Kalender), filtern, Eigenschaften ändern.', block('noteCollection')),
};
export default doc;
