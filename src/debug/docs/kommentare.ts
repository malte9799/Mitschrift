import type { DebugDoc } from '../debugDocs';
import { p, t } from '../kit';

const comment = (text: string, id: string) => ({ ...t(text), marks: [{ type: 'comment', attrs: { id } }] });

const doc: DebugDoc = {
  key: 'kommentare',
  title: 'Debug: Kommentare & Randnotizen',
  version: 2,
  doc: {
    type: 'doc',
    content: [
      p(t('Zum Testen: ', ['bold']), 'Text markieren → Sprechblasen-Knopf (oder ⌥⌘M). Klick auf eine markierte Stelle hebt den Kommentar hervor, „Erledigt“ entfernt beides. Mit Sync oder Teilen auf einem zweiten Gerät prüfen: anlegen, ändern, löschen, davor einen Block einfügen.'),
      p('Der ', comment('Three-Way-Handshake', 'dbg-comment-1'), ' baut eine TCP-Verbindung auf. Danach regelt das ', comment('Sliding Window', 'dbg-comment-2'), ' den Datenfluss.'),
    ],
    sideNotes: [
      { id: 'dbg-comment-1', pos: 0, dy: 0, side: 'right', style: 'card', color: 'yellow', title: 'SYN, SYN-ACK, ACK', body: 'Reihenfolge für die Klausur merken.', tags: ['Prüfungsrelevant'], comment: true, quote: 'Three-Way-Handshake' },
      { id: 'dbg-comment-2', pos: 0, dy: 0, side: 'right', style: 'card', color: 'blue', title: 'Nachfragen', body: 'Wie groß ist das Fenster am Anfang?', tags: ['Frage'], comment: true, quote: 'Sliding Window' },
    ],
  },
};
export default doc;
