import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, code, h2, h3, kbd, note, p, table, tryIt, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'suchen',
  title: 'Suchen & Tabs',
  parent: 'main',
  order: 52,
  section: 'order',
  art: 'search',
  blurb: 'Finden, filtern und zwei Notizen nebeneinander.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Irgendwo stand das doch … Mit der Suche findest du es wieder, und mit Tabs legst du zwei Notizen nebeneinander.'),

      h2('Suchen'),
      table(
        ['Wo', 'Was es durchsucht'],
        [[b('Alle Dokumente'), ' (', kbd('⌘F'), ')'], 'Titel, Inhalt und Tags, mit Operatoren, Schnellfiltern und gespeicherten Suchen. Die Lupe oben rechts klappt das Feld auf.'],
        [[b('Suchen & Befehle'), ' (', kbd('⌘K'), ')'], 'Notizen mit Textausschnitt, dazu Blöcke, Befehle, Glossar und Handbuch.'],
      ),

      h3('Suchen mit Operatoren'),
      p('Alle drei Suchfelder verstehen dieselben Kürzel. Mehrere Bedingungen verknüpfst du einfach durch Leerzeichen – es müssen alle passen.'),
      table(
        ['Du tippst', 'Du findest'],
        [[code('"genaue Wortfolge"')], 'Notizen mit genau dieser Folge'],
        [[code('-wort')], 'Notizen ohne dieses Wort (das Minus geht vor jeder Bedingung)'],
        [[code('tag:mathe'), ' oder ', code('#mathe')], 'Notizen mit dem Tag'],
        [[code('ordner:mathe'), ', ', code('ordner:ohne')], 'Notizen im Ordner (samt Unterordnern) bzw. ohne Ordner'],
        [[code('titel:'), ' / ', code('text:')], 'nur im Titel bzw. nur im Inhalt'],
        [[code('hat:aufgabe'), ', ', code('hat:offen')], 'Notizen mit Aufgaben bzw. mit offenen Aufgaben'],
        [[code('hat:bild'), ', ', code('link'), ', ', code('tabelle'), ', ', code('code'), ', ', code('formel'), ', ', code('anhang')], 'Notizen, die so etwas enthalten'],
        [[code('ist:favorit'), ', ', code('vorlage'), ', ', code('unterseite'), ', ', code('leer')], 'nach Eigenschaften der Notiz'],
        [code('ist:handschrift'), 'nur Handschrift-Notizen'],
        [[code('erstellt:2026'), ', ', code('geändert:heute'), ', ', code('geändert:>2026-11-01')], 'nach Datum: heute, gestern, woche, monat, Jahr, Monat oder Tag; mit > < davor'],
        [[code('status:offen'), ', ', code('punkte:>5'), ', ', code('fällig:<heute')], ['jede Eigenschaft unter ihrem Namen – bei Zahlen und Daten mit Vergleich, ', code('leer'), ' für nicht gesetzt']],
      ),
      p('Akzente und Groß-/Kleinschreibung spielen keine Rolle: „Übung“ findest du auch mit „ubung“.'),
      tryIt('palette', 'Suchen & Befehle öffnen', 'Probier zum Beispiel „hat:offen“ oder „geändert:woche“.'),
      h3('Gespeicherte Suchen'),
      p('Der kleine Pfeil neben der Lupe öffnet Schnellfilter wie Favoriten oder offene Aufgaben. Mit ', b('Suche speichern'), ' merkst du dir dort die aktuelle Suche unter einem Namen. Sie steht dann in der Seitenleiste unter „Gespeicherte Suchen“ – ein Klick führt sie aus, das × beim Darüberfahren löscht sie. So wird aus ', code('tag:klausur hat:offen'), ' ein Knopf „Offene Klausur-Aufgaben“.'),

      h2('Tabs und geteilte Ansicht'),
      p('Wenn du beim Mitschreiben aus einem Skript oder einer anderen Notiz abschreibst, willst du beide gleichzeitig sehen.'),
      h3('Tabs'),
      ul(
        ['Ein Klick mit dem Mausrad auf eine Notiz in der Seitenleiste (oder ', b('In neuem Tab öffnen'), ' im Rechtsklick-Menü) öffnet sie in einem neuen Tab. Die offenen Dokumente stehen als Tabs oben über dem Blatt; das Haus davor führt zurück zu Alle Dokumente, Aufgaben, Kalender und den anderen Ansichten.'],
        'Ein normaler Klick auf eine andere Notiz ersetzt den aktiven Tab – wie ein Link im Browser. Wer eine Notiz festhalten will, öffnet die nächste in einem neuen Tab.',
        ['Das ', b('×'), ' am Tab (oder ein Mausrad-Klick darauf) schließt ihn, das ', b('+'), ' legt eine neue Notiz in einem neuen Tab an. Bleibt nur ein Tab übrig, verschwindet die Leiste.'],
        'Die offenen Tabs bleiben auch nach einem Neustart erhalten (pro Gerät).',
      ),
      h3('Geteilte Ansicht'),
      ul(
        ['Das Symbol mit den zwei Hälften oben rechts in der Notiz öffnet eine Auswahl: Wähle die Notiz, die ', b('rechts daneben'), ' erscheinen soll. Schneller geht es mit ', kbd('⌥'), '-Klick auf eine Notiz in der Seitenleiste.'],
        'Beide Notizen lassen sich ganz normal bearbeiten, jede mit eigenem Bearbeiten-/Lernmodus. Menü und Tastenkürzel gelten für die Notiz, in die du zuletzt geklickt hast.',
        ['Mit dem ', b('×'), ' oben rechts in der rechten Hälfte (oder dem Symbol links davon) schließt du die Teilung wieder.'],
      ),
      note('In der geteilten Ansicht ist die Block-Leiste ausgeblendet, damit beide Hälften genug Platz haben. Blöcke fügst du mit ', b('/'), ' ein.'),
    ],
  }),
};

export default page;
