import type { DebugDoc } from '../debugDocs';
import { block, debugPage, p } from '../kit';

const column = (...content: object[]) => block('column', undefined, content);

const doc: DebugDoc = {
  key: 'spalten',
  title: 'Debug: Spalten',
  blocks: ['columns2', 'columns3'],
  doc: debugPage(
    'Spalten hinzufügen/entfernen, Breiten ändern, auflösen; schmales Fenster prüfen.',
    block('columns', { layout: 'equal' }, [column(p('TCP')), column(p('UDP'))]),
    block('columns', { layout: 'equal' }, [column(p('Eins')), column(p('Zwei')), column(p('Drei'))]),
  ),
};
export default doc;
