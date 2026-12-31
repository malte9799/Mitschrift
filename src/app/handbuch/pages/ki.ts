import type { HandbuchPage } from '@/app/handbuch/registry';
import { isTauri } from '@/platform';
import { b, code, columns, h2, h3, kbd, mark, note, ol, p, table, tip, tryIt, warning } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'ki',
  title: 'KI & Konnektoren',
  parent: 'main',
  order: 46,
  section: 'learn',
  art: 'ai',
  blurb: 'Der Assistent: fragen, lernen, schreiben. Dazu Programme verbinden.',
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
      warning('Bei Claude und OpenAI werden die offene Notiz und passende Ausschnitte anderer Notizen an den Dienst gesendet, sobald du die KI benutzt. Mit Ollama bleibt alles auf deinem Rechner.'),

      h2('Der Assistent'),
      note('Der Assistent ist eine Beta. Schalte ihn unter Verbinden → KI in Mitschrift → „Assistent (Beta)“ ein.'),
      p('Danach sitzt unten rechts der ', b('Assistent'), ' (oder ', kbd('⌥⌘A'), '). Er kennt die offene Notiz, das Handbuch und findet passende andere Notizen. Oben im Fenster wählst du, wobei er dir helfen soll:'),
      table(
        ['Modus', 'Wofür'],
        [b('Auto'), 'Alles rund um deine Notizen: fragen, zusammenfassen, verbessern, Lernstoff, Notizen finden.'],
        [b('Hilfezentrum'), 'Fragen zu Mitschrift, beantwortet aus diesem Handbuch – mit Link zur passenden Seite.'],
        [b('Lernen'), 'Erklärt den Stoff, fragt dich ab (eine Frage nach der anderen) und erstellt Lern-Blöcke.'],
        [b('Schreiben'), 'Neue Notizen, Gliederungen, Stichpunkte ausformulieren, Stil verbessern.'],
      ),
      p('Der Assistent schreibt nie von selbst in deine Notizen. Unter seinen Antworten stehen Knöpfe wie ', b('In Notiz einfügen'), ' oder ', b('Als neue Notiz'), '.'),
      tip('Beim Verbessern von Rechtschreibung oder Stil landen die Änderungen als markierter Korrektur-Block in der Notiz. Dort übernimmst du sie oder setzt sie zurück. Mit einer Auswahl prüft er nur diesen Teil.'),
      columns(
        [h3('Fragen in der Notiz'), p('Schreib eine Frage hin und drücke ', kbd('⌥⌘↩'), ' (oder ', code('/Frage beantworten'), '). Die Antwort erscheint darunter.')],
        [h3('Lernstoff'), p('Karteikarten, Quiz, Lückentexte, Zuordnungen, Reihenfolgen und offene Fragen – aus der Notiz oder zu einem Thema.')],
      ),
      p('Als Grundlage dienen der Text der Notiz und ihre Anhänge: PDF, Bilder, Word, PowerPoint, Excel und Textdateien. Ollama liest keine PDFs.'),
      tip('Lies erzeugte Karten einmal durch, bevor du damit lernst. Eine KI kann sich irren.'),

      h2('Programme verbinden'),
      table(
        ['Konnektor', 'Was er bringt'],
        [b('KI-Agenten'), 'Claude Desktop, Claude Code, Codex und Cursor suchen und lesen deine Notizen – alle, nur ausgewählte Dokumente (mit Unterseiten) oder nur die Tagesnotizen. Schreiben dürfen sie nur, wenn du es erlaubst – dann legen sie Notizen an, hängen Text an, ersetzen einzelne Stellen und ändern Titel, Tags und Ordner. Auch ganze Präsentationen mit Folien, Notizen und Übergängen können sie erstellen und ändern.'],
        [b('Kalender-Abos'), 'Termine aus iCal-Kalendern (Google, Apple, itslearning …), nur zum Lesen.'],
        [b('Anki'), 'Karten über das Menü „…“ im Assistenten an Anki übergeben (mit dem Add-on AnkiConnect).'],
        [b('GitHub'), 'Status verlinkter Issues und Pull Requests und deine offenen Aufgaben.'],
      ),
      p('API-Schlüssel, Token und Kalender-Adressen liegen im Schlüsselbund deines Systems. Auf dem Mac liegen sie in einer Datei im App-Ordner, die nur dein Benutzerkonto lesen kann.'),
    ],
  }),
};

export default page;
