import type { HandbuchPage } from '@/app/handbuch/registry';
import { isTauri } from '@/platform';
import { b, code, columns, h2, h3, kbd, mark, note, ol, p, table, tip, tryIt, ul, warning } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'ki',
  title: 'KI & Konnektoren',
  parent: 'main',
  order: 46,
  section: 'learn',
  art: 'ai',
  blurb: 'Fragen beantworten, Lernstoff erzeugen, Programme verbinden.',
  doc: () => ({
    type: 'doc',
    content: [
      p('In der ', mark('Desktop-App', 'Lila'), ' kann dir eine KI beim Lernen helfen, und andere Programme können mit deinen Notizen arbeiten. Alles davon ist freiwillig: Ohne Einrichtung passiert nichts. Du findest es unter ', b('Verbinden'), ' in der Seitenleiste.'),
      note('Diese Funktionen gibt es nur in der Desktop-App, nicht im Browser.'),

      h2('Einrichten'),
      ol(
        ['Öffne ', b('Verbinden'), ' in der Seitenleiste.'],
        ['Wähle unter ', b('KI-Dienst'), ' Claude, OpenAI oder Ollama.'],
        ['Trage den API-Schlüssel ein. Bei Ollama brauchst du keinen: Das Modell läuft auf deinem Rechner.'],
      ),
      // Die Konnektoren gibt es nur in der Desktop-App – im Browser wäre die Seite leer.
      ...(isTauri ? [tryIt('go:/verbinden', 'Verbinden öffnen', 'Hier richtest du den KI-Dienst ein.')] : []),
      warning('Bei Claude und OpenAI wird die offene Notiz an den Dienst gesendet, sobald du die KI benutzt. Mit Ollama bleibt sie auf deinem Rechner.'),

      h2('Was die KI kann'),
      columns(
        [h3('KI-Assistent'), p(kbd('⌥⌘A'), ' öffnet ihn. Er fasst die Notiz zusammen, beantwortet eigene Fragen und baut daraus Lernstoff.')],
        [h3('Fragen in der Notiz'), p('Schreib eine Frage hin und drücke ', kbd('⌥⌘↩'), ' (oder ', code('/Frage beantworten'), '). Die Antwort erscheint darunter.')],
      ),
      p('Aus einer Notiz oder zu einem Thema erzeugt der Assistent:'),
      ul('Karteikarten und Quiz', 'Lückentexte', 'Zuordnungen und Reihenfolgen', 'offene Fragen'),
      p('Als Grundlage für Antworten dienen der Text der Notiz und ihre Anhänge: PDF, Bilder, Word, PowerPoint, Excel und Textdateien. Ollama liest keine PDFs.'),
      tip('Lies erzeugte Karten einmal durch, bevor du damit lernst. Eine KI kann sich irren.'),

      h2('Programme verbinden'),
      table(
        ['Konnektor', 'Was er bringt'],
        [b('KI-Agenten'), 'Claude Desktop, Claude Code, Codex und Cursor suchen und lesen deine Notizen – alle, nur ausgewählte Dokumente (mit Unterseiten) oder nur die Tagesnotizen. Schreiben dürfen sie nur, wenn du es erlaubst.'],
        [b('Kalender-Abos'), 'Termine aus iCal-Kalendern (Google, Apple, itslearning …), nur zum Lesen.'],
        [b('Anki'), 'Karten aus dem Assistenten direkt an Anki übergeben (mit dem Add-on AnkiConnect).'],
        [b('GitHub'), 'Status verlinkter Issues und Pull Requests und deine offenen Aufgaben.'],
      ),
      p('API-Schlüssel, Token und Kalender-Adressen liegen im Schlüsselbund deines Systems.'),
    ],
  }),
};

export default page;
