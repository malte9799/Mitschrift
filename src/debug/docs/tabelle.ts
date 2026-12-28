import type { DebugDoc } from '../debugDocs';
import { block, debugPage, h, p } from '../kit';

const cell = (type: string, text: string, attrs?: object) => block(type, attrs, [text ? p(text) : p()]);
const row = (type: string, ...texts: string[]) => block('tableRow', undefined, texts.map((text) => cell(type, text)));
const sized = (type: string, widths: number[], ...texts: string[]) =>
  block('tableRow', undefined, texts.map((text, i) => cell(type, text, { colwidth: [widths[i]] })));

const WIDE = [160, 220, 140, 180, 260];

const doc: DebugDoc = {
  key: 'tabelle',
  title: 'Debug: Tabelle',
  blocks: ['table'],
  version: 4,
  doc: debugPage(
    'Spalte und Zeile am Griff ziehen (verschieben) und antippen (Menü). Spaltenlinie ziehen: Die Tabelle bleibt möglichst auf Seitenbreite; die letzte Kante ändert ihre Breite. Mehrere Zellen auswählen und verbinden, wieder teilen. Am Handy alles mit dem Finger; mit offener Tastatur bleibt die Leiste sichtbar. Mac-App/Android: Haptik-Tick beim Einrasten.',
    h('Einfach'),
    block('table', undefined, [
      row('tableHeader', 'Protokoll', 'Art', 'Port'),
      row('tableCell', 'TCP', 'verbindungsorientiert', '6'),
      row('tableCell', 'UDP', 'verbindungslos', '17'),
      row('tableCell', 'ICMP', 'Meldungen', '1'),
    ]),
    h('Breiter als die Seite'),
    block('table', undefined, [
      sized('tableHeader', WIDE, 'Fach', 'Thema', 'Datum', 'Raum', 'Notiz'),
      sized('tableCell', WIDE, 'Mathe', 'Integralrechnung', '12. Oktober', 'B 204', 'Formelsammlung erlaubt'),
      sized('tableCell', WIDE, 'Geschichte', 'Kalter Krieg', '3. November', 'A 110', ''),
    ]),
    h('Verbundene Zellen und Kopfspalte'),
    block('table', undefined, [
      block('tableRow', undefined, [cell('tableHeader', 'Zeit'), cell('tableHeader', 'Vormittag', { colspan: 2 }), cell('tableHeader', 'Nachmittag')]),
      block('tableRow', undefined, [cell('tableHeader', 'Montag'), cell('tableCell', 'Mathe'), cell('tableCell', 'Physik'), cell('tableCell', 'Sport', { rowspan: 2 })]),
      block('tableRow', undefined, [cell('tableHeader', 'Dienstag'), cell('tableCell', 'Englisch'), cell('tableCell', 'Kunst')]),
      block('tableRow', { height: 90 }, [cell('tableHeader', 'Mittwoch'), cell('tableCell', 'Deutsch'), cell('tableCell', 'Bio'), cell('tableCell', 'frei')]),
    ]),
  ),
};
export default doc;
