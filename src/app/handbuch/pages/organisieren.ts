import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, figure, h2, h3, kbd, note, noteLink, ol, p, tryIt, ul, warning } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'organisieren',
  title: 'Notizen organisieren',
  parent: 'main',
  order: 50,
  section: 'order',
  art: 'organize',
  blurb: 'Ordner, Unterseiten, Tags, Eigenschaften und Papierkorb.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Mit der Zeit kommen viele Notizen zusammen. Mitschrift gibt dir mehrere Werkzeuge, um den Überblick zu behalten – du musst nicht alle nutzen. Viele kommen mit ein paar Ordnern (zum Beispiel für Schulfächer) schon bestens aus.'),

      h2('Ordner'),
      p('In Ordnern legst du Notizen ab, die zusammengehören. Du findest sie in der Seitenleiste; jeder Ordner hat einen eigenen Namen, ein Symbol und eine Farbe. Was noch keinen Ordner hat, liegt unter ', b('Unsortiert'), '.'),
      h3('Ordner anlegen'),
      ol(
        ['Klicke in der Seitenleiste neben „Ordner“ auf das ', b('Plus'), ' (oder wähle ', b('Ablage → Neuer Ordner …'), ').'],
        'Gib einen Titel ein. Das Symbol wählst du direkt davor, die Farbe in der Reihe mit den Farbkreisen; die Pipette am Ende öffnet eine eigene Farbe. Beschreibung, Symbol und Farbe sind freiwillig.',
        ['Über das Menü eines Ordners (Rechtsklick oder die drei Punkte) legst du mit ', b('Neuer Unterordner …'), ' Ordner in Ordnern an.'],
      ),
      h3('Notizen einsortieren'),
      ul(
        'Zieh eine Notiz in der Seitenleiste auf einen Ordner. Auch Ordner lassen sich so ineinander ziehen.',
        ['Oder wähle ', b('In Ordner verschieben'), ' per Rechtsklick auf die Notiz oder im Menü ', b('Ablage'), '. Das geht auch auf dem Handy.'],
        ['Mehrere auf einmal: Wähle Notizen in der Seitenleiste mit ', kbd('⌘'), '-Klick einzeln oder mit ', kbd('⇧'), '-Klick als Bereich aus. Dann ziehst du sie zusammen, oder du klickst mit rechts auf die Auswahl: Dort kannst du alle verschieben, zu den Favoriten nehmen, in neuen Tabs öffnen oder in den Papierkorb legen. ', kbd('Esc'), ' hebt die Auswahl auf.'],
        ['Das ', b('Plus'), ' an einem Ordner legt eine neue Notiz direkt darin an.'],
      ),
      p('Unterseiten liegen immer im Ordner ihrer obersten Notiz. Verschiebst du eine Unterseite selbst in einen Ordner, wird sie zur eigenständigen Notiz.'),
      h3('Ordner ändern und löschen'),
      p('Im Menü des Ordners änderst du mit ', b('Bearbeiten …'), ' Name und Aussehen. ', b('Ordner löschen …'), ' entfernt nur den Ordner: Die Notizen darin bleiben erhalten und rücken eine Ebene nach oben.'),
      h3('Lieber ohne Ordner?'),
      p('Der kleine Pfeil oben in der Seitenleiste öffnet ihre Optionen. Unter „Zeigen“ wechselst du zwischen ', b('Ordner'), ' und ', b('Dokumente'), ' – der Liste aller Notizen ohne Ordner. Deine Ordner bleiben dabei bestehen.'),

      figure('nesting', 'Unterseiten ordnen nach Ort, Tags quer dazu.'),

      h2('Unterseiten'),
      p('Jede Notiz kann Unterseiten haben – und die wiederum eigene Unterseiten. Anders als ein Ordner ist die Elternnotiz selbst eine Seite mit Inhalt: etwa eine Notiz „Geschichte“ mit den Unterseiten „Antike“, „Mittelalter“ und „Neuzeit“.'),
      h3('Unterseite anlegen'),
      ul(
        ['In der Seitenleiste mit der Maus über eine Notiz fahren und auf das ', b('Plus'), ' klicken.'],
        [b('Ablage → Neue Unterseite'), ' bzw. ', kbd('⇧⌥⌘N'), ', während die Elternnotiz geöffnet ist.'],
        ['Beim Verlinken mit ', b('[['), ' eine neue Notiz direkt als Unterseite anlegen (', noteLink('verknuepfen', 'Verknüpfen & Graph'), ').'],
      ),
      p('Eine neue Unterseite übernimmt automatisch die Tags ihrer Elternnotiz.'),
      h3('Notizen umsortieren'),
      p('Zieh eine Notiz in der Seitenleiste auf eine andere, um sie zu deren Unterseite zu machen. Ziehst du sie auf einen Ordner oder eine freie Stelle der Liste, wird sie wieder eigenständig. Eine Notiz lässt sich nicht in ihre eigene Unterseite schieben – Mitschrift verhindert das.'),
      p('Oben in jeder Unterseite zeigt eine Pfadzeile (', b('Breadcrumbs'), '), wo sie einsortiert ist, samt Ordner; ein Klick auf einen Eintrag bringt dich eine Ebene höher. Unter jeder Notiz listet Mitschrift außerdem automatisch ihre Unterseiten auf.'),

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
        [b('Seitenleiste:'), ' Rechts neben „Ordner“ bzw. „Dokumente“ auf ', b('Tags'), ' klicken und einen Tag wählen. Die Liste zeigt dann nur noch passende Notizen; das × hebt den Filter auf. Solange ein Filter aktiv ist, bekommt jede neue Notiz diesen Tag automatisch.'],
        [b('Alle Dokumente:'), ' Tags anklicken, um zu filtern, oder unter „Gruppieren“ nach Tags oder Ordnern gruppieren.'],
        [b('Kalender und Glossar'), ' lassen sich ebenfalls nach Tags filtern.'],
      ),

      tryIt('go:/', 'Alle Dokumente öffnen', 'Dort filterst du oben nach Tags.'),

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

      h2('Favoriten'),
      p('Notizen, die du ständig brauchst – den Stundenplan, die aktuelle Projektnotiz –, markierst du als Favorit. Sie stehen dann ganz oben in der Seitenleiste. Favorit wirst du über:'),
      ul(
        ['den Stern auf einer Kachel in der ', b('Übersicht „Alle Dokumente“'), ','],
        [b('Ablage → Zu Favoriten hinzufügen'), ','],
        ['den Reiter ', b('Info'), ' in der Block-Leiste.'],
      ),

      h2('Papierkorb'),
      p('Gelöschte Notizen verschwinden nicht sofort, sondern wandern in den Papierkorb (', b('Einstellungen → Papierkorb'), '). Dort bleiben sie 30 Tage. Innerhalb dieser Zeit kannst du sie mit einem Klick wiederherstellen; danach löscht Mitschrift sie endgültig.'),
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
