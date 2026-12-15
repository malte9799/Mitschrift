import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, code, h2, h3, kbd, note, noteLink, ol, p, table, tip, ul, warning } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'organisieren',
  title: 'Notizen organisieren',
  parent: 'main',
  order: 50,
  section: 'Ordnung halten',
  doc: () => ({
    type: 'doc',
    content: [
      p('Mit der Zeit kommen viele Notizen zusammen. Mitschrift gibt dir mehrere Werkzeuge, um den Überblick zu behalten – du musst nicht alle nutzen. Viele kommen mit Unterseiten und ein paar Tags (zum Beispiel für Schulfächer) schon bestens aus.'),

      h2('Unterseiten'),
      p('Jede Notiz kann Unterseiten haben – und die wiederum eigene Unterseiten. So entsteht eine Gliederung wie in einem Ordner: etwa eine Notiz „Biologie“ mit den Unterseiten „Zellbiologie“, „Genetik“ und „Ökologie“.'),
      h3('Unterseite anlegen'),
      ul(
        ['In der Seitenleiste mit der Maus über eine Notiz fahren und auf das ', b('Plus'), ' klicken.'],
        [b('Ablage → Neue Unterseite'), ' bzw. ', kbd('⇧⌥⌘N'), ', während die Elternnotiz geöffnet ist.'],
        ['Beim Verlinken mit ', b('[['), ' eine neue Notiz direkt als Unterseite anlegen (', noteLink('verknuepfen', 'Verknüpfen & Graph'), ').'],
      ),
      p('Eine neue Unterseite übernimmt automatisch die Tags ihrer Elternnotiz.'),
      h3('Notizen umsortieren'),
      p('Zieh eine Notiz in der Seitenleiste auf eine andere, um sie zu deren Unterseite zu machen. Ziehst du sie auf eine freie Stelle der Liste, wandert sie zurück auf die oberste Ebene. Eine Notiz lässt sich nicht in ihre eigene Unterseite schieben – Mitschrift verhindert das.'),
      p('Oben in jeder Unterseite zeigt eine Pfadzeile (', b('Breadcrumbs'), '), wo sie einsortiert ist; ein Klick auf einen Eintrag bringt dich eine Ebene höher. Unter jeder Notiz listet Mitschrift außerdem automatisch ihre Unterseiten auf.'),

      h2('Tags'),
      p('Tags sind farbige Etiketten. Eine Notiz kann beliebig viele davon haben – „Mathe“, „Klausur“, „Referat“ … Anders als Unterseiten ordnen Tags eine Notiz nicht an einer Stelle ein, sondern quer durch alle Bereiche.'),
      h3('Tags vergeben und verwalten'),
      ol(
        ['Klicke unter dem Titel einer Notiz auf das ', b('Plus'), ' in der Tag-Zeile.'],
        ['Tippe einen Namen. Gibt es den Tag schon, wählst du ihn aus; sonst legt ', kbd('↵'), ' ihn neu an – mit einer Farbe, die noch kein anderer Tag hat.'],
        'Ein erneuter Klick auf einen gewählten Tag entfernt ihn wieder von der Notiz.',
      ),
      p('Über den Stift neben einem Tag änderst du seinen Namen und seine Farbe; dort kannst du ihn auch ganz löschen (die Notizen selbst bleiben natürlich erhalten).'),
      h3('Nach Tags filtern'),
      ul(
        [b('Seitenleiste:'), ' Rechts neben „Alle Notizen“ auf ', b('Tags'), ' klicken und einen Tag wählen. Die Liste zeigt dann nur noch passende Notizen; das × hebt den Filter auf. Solange ein Filter aktiv ist, bekommt jede neue Notiz diesen Tag automatisch.'],
        [b('Übersicht:'), ' Tags anklicken, um zu filtern, oder unter „Gruppieren“ nach Tags gruppieren.'],
        [b('Kalender und Glossar'), ' lassen sich ebenfalls nach Tags filtern.'],
      ),

      h2('Eigenschaften'),
      p('Eigenschaften sind benannte Felder an einer Notiz – zum Beispiel ', b('Status'), ' (Offen, In Arbeit, Fertig), ', b('Fällig'), ' (Datum), ', b('Punkte'), ' (Zahl) oder ', b('Quelle'), ' (Link). Sie stehen unter den Tags und machen Notizen sortier- und filterbar.'),
      ol(
        ['Klicke unter dem Titel auf ', b('+ Eigenschaft'), '.'],
        ['Wähle eine vorhandene Eigenschaft oder lege mit ', b('Neue Eigenschaft …'), ' eine an: Name und Typ (Text, Nummer, Checkbox, Datum, URL, Auswahl, Mehrfachauswahl, Verknüpfung, Formel).'],
        'Trag den Wert ein. Ein Klick auf den Namen ändert die Eigenschaft für alle Notizen – auch den Typ; vorhandene Werte werden so gut es geht umgewandelt.',
      ),
      p('Der Typ gehört der Eigenschaft, nicht der einzelnen Notiz: „Status“ hat in jeder Notiz dieselben Auswahlmöglichkeiten. Mit dem ', b('×'), ' rechts blendest du eine Eigenschaft nur in dieser Notiz aus.'),
      h3('Alle Notizen als Datenbank'),
      p('Der Block ', b('Notizen-Datenbank'), ' (', b('/notizen-datenbank'), ') zeigt alle Notizen als Zeilen und ihre Eigenschaften als Spalten – mit denselben Ansichten wie eine ', noteLink('bloecke-tabellen', 'Sammlung'), ': Tabelle, Board, Galerie, Liste und Kalender, dazu Filter, Sortierung, Gruppen und Formeln. Ein Board nach „Status“ gruppiert, ein Kalender nach „Fällig“ – ohne etwas doppelt zu pflegen.'),
      ul(
        'Änderungen in einer Zelle gelten sofort in der Notiz; eine neue Zeile legt eine neue Notiz an.',
        'Wird eine Zeile gelöscht, wandert die Notiz in den Papierkorb.',
        ['Importierte Notizen bringen ihr Frontmatter mit (', noteLink('export', 'Export, Import & Backup'), '); beim Ordner-Speicher stehen die Eigenschaften auch im Markdown-Spiegel, so dass Obsidian sie lesen kann.'],
      ),

      h2('Tabs und geteilte Ansicht'),
      p('Wenn du beim Mitschreiben aus einem Skript oder einer anderen Notiz abschreibst, willst du beide gleichzeitig sehen.'),
      h3('Tabs'),
      ul(
        [kbd('⌘'), '-Klick (Windows: ', kbd('Strg'), '-Klick) oder Klick mit dem Mausrad auf eine Notiz in der Seitenleiste öffnet sie in einem neuen Tab. Ab dem zweiten Tab erscheint die Tab-Leiste über der Notiz.'],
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

      h2('Favoriten'),
      p('Notizen, die du ständig brauchst – den Stundenplan, die aktuelle Projektnotiz –, markierst du als Favorit. Sie stehen dann ganz oben in der Seitenleiste. Favorit wirst du über:'),
      ul(
        ['den Stern auf einer Kachel in der ', b('Übersicht'), ','],
        [b('Ablage → Zu Favoriten hinzufügen'), ','],
        ['den Reiter ', b('Info'), ' in der Block-Leiste.'],
      ),

      h2('Suchen'),
      table(
        ['Wo', 'Was es durchsucht'],
        [[b('Seitenleiste'), ' (', kbd('⌘F'), ')'], 'Titel, Inhalt und Tags – die Liste filtert sich beim Tippen.'],
        [[b('Suchen & Befehle'), ' (', kbd('⌘K'), ')'], 'Notizen mit Textausschnitt, dazu Blöcke, Befehle, Glossar und Handbuch.'],
        [b('Übersicht'), 'Titel und Inhalt, kombinierbar mit Tag-Filter und Sortierung.'],
      ),

      h3('Suchen mit Operatoren'),
      p('Alle drei Suchfelder verstehen dieselben Kürzel. Mehrere Bedingungen verknüpfst du einfach durch Leerzeichen – es müssen alle passen.'),
      table(
        ['Du tippst', 'Du findest'],
        [[code('"genaue Wortfolge"')], 'Notizen mit genau dieser Folge'],
        [[code('-wort')], 'Notizen ohne dieses Wort (das Minus geht vor jeder Bedingung)'],
        [[code('tag:mathe'), ' oder ', code('#mathe')], 'Notizen mit dem Tag'],
        [[code('titel:'), ' / ', code('text:')], 'nur im Titel bzw. nur im Inhalt'],
        [[code('hat:aufgabe'), ', ', code('hat:offen')], 'Notizen mit Aufgaben bzw. mit offenen Aufgaben'],
        [[code('hat:bild'), ', ', code('link'), ', ', code('tabelle'), ', ', code('code'), ', ', code('formel'), ', ', code('anhang')], 'Notizen, die so etwas enthalten'],
        [[code('ist:favorit'), ', ', code('vorlage'), ', ', code('unterseite'), ', ', code('leer')], 'nach Eigenschaften der Notiz'],
        [[code('erstellt:2026'), ', ', code('geändert:heute'), ', ', code('geändert:>2026-11-01')], 'nach Datum: heute, gestern, woche, monat, Jahr, Monat oder Tag; mit > < davor'],
        [[code('status:offen'), ', ', code('punkte:>5'), ', ', code('fällig:<heute')], ['jede Eigenschaft unter ihrem Namen – bei Zahlen und Daten mit Vergleich, ', code('leer'), ' für nicht gesetzt']],
      ),
      p('Akzente und Groß-/Kleinschreibung spielen keine Rolle: „Übung“ findest du auch mit „ubung“.'),
      h3('Gespeicherte Suchen'),
      p('Taucht in der Seitenleiste neben dem Suchfeld ein ', b('Stern'), ' auf, merkst du dir die aktuelle Suche damit unter einem Namen. Sie steht dann unter „Gespeicherte Suchen“ – ein Klick führt sie aus, das × beim Darüberfahren löscht sie. So wird aus ', code('tag:klausur hat:offen'), ' ein Knopf „Offene Klausur-Aufgaben“.'),

      h2('Schnellerfassung'),
      p('Ein Gedanke, ein Link, eine Aufgabe – festhalten, ohne die Notiz zu verlassen, in der du gerade bist. ', kbd('⌥⌘J'), ' (oder ', b('Ablage → Schnellerfassung'), ') öffnet ein kleines Fenster, du tippst und legst ab.'),
      ul(
        [b('Eingang'), ' ist eine Sammelnotiz, die beim ersten Mal angelegt wird. Alternativ legst du in die ', b('Tagesnotiz'), ' ab; die Wahl merkt sich Mitschrift.'],
        ['Jede Zeile wird ein Absatz. Eine Zeile mit ', code('[] '), ' am Anfang wird zur Aufgabe mit Kästchen, eine alleinstehende Adresse zum Link.'],
        [kbd('⌘'), kbd('↩'), ' legt ab und schließt, ', kbd('⇧⌘↩'), ' legt ab und lässt das Fenster für den nächsten Gedanken offen.'],
      ),
      p('Später sortierst du den Eingang aus: Abschnitte in eigene Notizen verschieben, Aufgaben abhaken.'),

      h2('Tagesnotiz'),
      p('Die Tagesnotiz ist deine Notiz für heute – ein fester Ort für Aufgaben und Gedanken des Tages. Der Titel ist das Datum (', code('2026-12-15'), '), dazu bekommt sie den Tag „Tagesnotiz“ und die Abschnitte „Aufgaben“ und „Notizen“.'),
      ul(
        [b('Heute'), ' in der Seitenleiste oder ', kbd('⌥⌘T'), ' öffnet sie – beim ersten Mal wird sie angelegt, danach landest du immer in derselben.'],
        ['Im ', noteLink('kalender', 'Kalender'), ' öffnet oder legt „Tagesnotiz“ unter dem gewählten Tag die Notiz zu diesem Datum an – auch für vergangene und kommende Tage.'],
        [code('tag:tagesnotiz hat:offen'), ' sammelt alle liegengebliebenen Aufgaben.'],
      ),

      h2('Vorlagen'),
      p('Vorlagen ersparen dir, für wiederkehrende Notizen jedes Mal dasselbe Gerüst zu bauen. Klicke in der Seitenleiste auf den kleinen Pfeil neben ', b('Neue Notiz'), ' oder wähle ', b('Ablage → Neue Notiz aus Vorlage'), '. Mitgeliefert sind:'),
      table(
        ['Vorlage', 'Inhalt'],
        [b('Unterrichts-Mitschrift'), 'Thema, Kernaussagen, offene Fragen.'],
        [b('Klausur-Vorbereitung'), 'Themen-Sammlung mit Status-Board, Lernplan und Stolpersteinen.'],
        [b('Projekt / Gruppenarbeit'), 'Ziel und Beteiligte nebeneinander, dazu eine Aufgabenliste.'],
        [b('Cornell-Notizen'), 'Stichworte links, Notizen rechts, Zusammenfassung unten – eine bewährte Mitschreibmethode.'],
      ),
      h3('Eigene Vorlagen'),
      p('Jede Notiz kann selbst zur Vorlage werden: Öffne sie und wähle ', b('Ablage → Als Vorlage verwenden'), '. Sie erscheint dann im Vorlagen-Menü unter den mitgelieferten. Neue Notizen aus deiner Vorlage übernehmen ihren Inhalt und ihre Tags, der Titel bleibt leer. Ein zweiter Klick auf den Menüpunkt macht die Notiz wieder zu einer normalen Notiz.'),
      tip('Bau dir zum Beispiel eine Vorlage „Laborprotokoll“ mit den Überschriften Fragestellung, Material, Durchführung, Beobachtung und Auswertung.'),

      h2('Papierkorb'),
      p('Gelöschte Notizen verschwinden nicht sofort, sondern wandern in den Papierkorb (Seitenleiste → ', b('Mehr → Papierkorb'), '). Dort bleiben sie 30 Tage. Innerhalb dieser Zeit kannst du sie mit einem Klick wiederherstellen; danach löscht Mitschrift sie endgültig.'),
      ul(
        ['Löschen kannst du eine Notiz über das Papierkorb-Symbol in der Seitenleiste, über ', b('Ablage → Notiz löschen …'), ' oder im Reiter ', b('Info'), ' der Block-Leiste.'],
        'Hat die Notiz Unterseiten, bleiben diese erhalten und rücken eine Ebene nach oben.',
        ['Im Papierkorb holt ', b('Wiederherstellen'), ' eine Notiz zurück zu deinen Notizen. ', b('Endgültig löschen'), ' entfernt eine einzelne Notiz sofort, ', b('Papierkorb leeren'), ' alle auf einmal.'],
      ),
      warning('Endgültig gelöschte Notizen lassen sich nicht wiederherstellen – außer aus einem Backup (', noteLink('export', 'Export, Import & Backup'), ').'),
      note('Neue Notizen, in die du nichts geschrieben hast, räumt Mitschrift beim nächsten Start von selbst weg – sie landen gar nicht erst im Papierkorb.'),
    ],
  }),
};

export default page;
