import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const doc: DebugDoc = {
  key: 'datei-anhang',
  title: 'Debug: Datei-Anhang',
  blocks: ['attachment'],
  doc: debugPage('Datei wählen oder hineinziehen (PDF, ZIP); Vorschau, Herunterladen, Löschen.', block('attachment', { fileId: null })),
};
export default doc;
