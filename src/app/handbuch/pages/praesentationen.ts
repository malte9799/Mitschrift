import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, h2, h3, kbd, note, noteLink, p, table, tip, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'praesentationen',
  title: 'Präsentationen',
  parent: 'main',
  order: 45,
  section: 'learn',
  art: 'present',
  blurb: 'Folien gestalten wie in Keynote – mit Übergängen und Referentenansicht.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Eine Präsentation in Mitschrift ist ein eigener Notiztyp: Du gestaltest Folien frei – mit Textfeldern, Formen und Bildern – und führst sie danach im Vollbild vor. Sie liegt wie jede andere Notiz in deiner Seitenleiste, lässt sich suchen, taggen und teilen.'),

      h2('Eine Präsentation anlegen'),
      ul(
        [b('Ablage › Neue Präsentation'), ' im Menü.'],
        ['In der Seitenleiste auf den Pfeil neben ', b('Neues Dokument'), ' klicken und ', b('Neue Präsentation'), ' wählen.'],
        ['Über die Befehlspalette (', kbd('⌘K'), '): „Neue Präsentation“ tippen.'],
      ),
      p('Du bekommst eine Titelfolie. Alles Weitere fügst du an der linken Folienleiste und in der Werkzeugleiste hinzu.'),

      h2('Folien bearbeiten'),
      ul(
        [b('Folien'), ': Links siehst du alle Folien als Miniaturen. Mit dem Plus legst du eine neue an, per Ziehen sortierst du um, per Rechtsklick oder über ', b('…'), ' duplizierst, überspringst oder löschst du sie. Am Handy im Hochformat liegt die Leiste unten.'],
        [b('Layouts'), ': Titel, Titel und Inhalt, zwei Spalten, Zitat und weitere – ein Layout setzt nur Platzhalter; du kannst alles danach frei verschieben.'],
        [b('Textfelder'), ': Doppelklick auf ein Feld, dann tippen. Fett, kursiv, Listen und Überschriften gehen wie im Rest von Mitschrift.'],
        [b('Formen'), ': Rechteck, Ellipse, Pfeil, Stern und mehr. Füllung, Rand und Transparenz stellst du rechts ein; in Formen kannst du auch schreiben.'],
        [b('Bilder'), ': Ziehe ein Bild auf die Folie oder füge es ein.'],
        [b('Themen'), ': Hell, Dunkel, Papier, Kontrast und mehr ändern Farben und Schriften der ganzen Präsentation auf einmal.'],
      ),
      tip('Mit Shift beim Ziehen sperrst du die Richtung, beim Skalieren bleibt das Seitenverhältnis. Hilfslinien rasten an Mitte und Rändern ein; in der Mac-App mit Force-Touch-Trackpad spürst du das als kurzes Tippen.'),

      h3('Tastenkürzel im Editor'),
      table(
        ['Taste', 'Aktion'],
        [kbd('⌘A'), 'Alles auswählen'],
        [kbd('⌘D'), 'Duplizieren'],
        [[kbd('⌘C'), ' ', kbd('⌘X'), ' ', kbd('⌘V')], 'Kopieren, Ausschneiden, Einfügen – auch zwischen Folien'],
        [kbd('⌫'), 'Löschen'],
        [kbd('⌘Z'), 'Rückgängig (', kbd('⇧⌘Z'), ' wiederholt)'],
        [[kbd('⌘]'), ' ', kbd('⌘[')], 'Eine Ebene nach vorn / hinten (mit ', kbd('⌥'), ' ganz nach vorn / hinten)'],
        [kbd('↵'), 'Ausgewählten Text bearbeiten (oder einfach lostippen)'],
        [[kbd('←'), kbd('→'), kbd('↑'), kbd('↓')], 'Auswahl um 1 verschieben, mit ', kbd('⇧'), ' um 10'],
        [kbd('Esc'), 'Textbearbeitung beenden, Auswahl aufheben'],
        [[kbd('⇧'), ' beim Ziehen'], 'Gerade verschieben, Seitenverhältnis halten, in 15°-Schritten drehen'],
        [[kbd('⌥'), ' beim Ziehen'], 'Kopie ziehen'],
      ),

      h2('Übergänge, Aufbauten und Morphen'),
      ul(
        [b('Übergang'), ': Wie eine Folie ins Bild kommt – Überblenden, Schieben, Zoom und mehr. Du stellst ihn je Folie ein.'],
        [b('Aufbau'), ': Elemente erscheinen Schritt für Schritt – per Klick, gleichzeitig oder automatisch danach. So erzählst du Punkt für Punkt.'],
        [b('Morphen (Magisch bewegen)'), ': Mitschrift sucht zu jedem Objekt der nächsten Folie sein Gegenstück – dieselbe Kopie, dasselbe Bild, ähnlicher Text oder eine Form in der Nähe – und lässt es fließend übergehen: Position, Größe, Drehung, Farbe und sogar die Form (aus einem Rechteck wird ein Kreis oder ein Stern). Am einfachsten: Folie duplizieren und auf der Kopie verändern.'],
        [b('Abgleich'), ': ', b('Automatisch'), ' ordnet auch ähnliche Formen, Bilder und Texte zu, ', b('Nur gleiche Objekte'), ' nur echte Kopien.'],
        [b('Text'), ': ', b('Ganze Objekte'), ' blendet geänderten Text über, bei ', b('Wörter'), ' oder ', b('Zeichen'), ' wandern gleiche Wörter bzw. Buchstaben an ihre neue Stelle.'],
      ),

      h2('Vorführen und Referentenansicht'),
      p('Starte mit ', b('Präsentieren'), ' oben rechts. Der Pfeil daneben bietet den Start ab der ersten oder der aktuellen Folie und die Referentenansicht.'),
      table(
        ['Taste', 'Aktion'],
        [[kbd('→'), ', ', kbd('Leertaste'), ', ', kbd('↵')], 'Weiter (zeigt auch den nächsten Aufbau)'],
        [kbd('←'), 'Zurück'],
        [[kbd('Pos1'), ' / ', kbd('Ende')], 'Erste / letzte Folie'],
        [['Zahl + ', kbd('↵')], 'Zu dieser Folie springen'],
        [kbd('G'), 'Folienübersicht'],
        [[kbd('B'), ' / ', kbd('W')], 'Schwarzer / weißer Bildschirm'],
        [kbd('L'), 'Laserpointer'],
        [kbd('F'), 'Vollbild'],
        [kbd('P'), 'Referentenansicht'],
        [kbd('Esc'), 'Beenden'],
      ),
      p('Die ', b('Referentenansicht'), ' zeigt dir aktuelle und nächste Folie, deine Notizen, die Uhr und die Laufzeit. Das Publikum sieht nur die Folie – am besten legst du die Präsentation auf den Beamer und die Referentenansicht auf deinen Bildschirm.'),
      note('Das hier ist der Folien-Editor. Wie du eine normale Textnotiz als Folien zeigst, steht unter ', noteLink('praesentieren', 'Präsentieren'), '.'),

      h2('Präsentationen importieren'),
      p('Hast du schon Folien in PowerPoint, LibreOffice, Google Folien oder Keynote? Mit ', b('Ablage › Importieren › Präsentation …'), ' wird daraus eine neue Präsentationsnotiz.'),
      table(
        ['Programm', 'So kommst du an die Datei'],
        [[b('PowerPoint')], '.pptx, .ppsx und .potx direkt importieren'],
        [[b('Google Folien')], ['Datei › Herunterladen › Microsoft PowerPoint (.pptx)']],
        [[b('LibreOffice, OpenOffice')], '.odp direkt importieren'],
        [[b('Keynote')], ['In Keynote ', b('Ablage › Exportieren › PowerPoint'), ', dann die .pptx importieren. Eine .key-Datei selbst lässt sich nur eingeschränkt lesen: Du bekommst höchstens das Vorschaubild der ersten Folie.']],
      ),
      p('Übernommen werden Texte (mit fett, kursiv, Listen, Ausrichtung und Farbe), Formen, Linien, Bilder, Hintergründe, Referentennotizen und der Folienwechsel grob. Versteckte Folien werden zu übersprungenen Folien. Danach ist alles ganz normal bearbeitbar.'),
      note('Grenzen: Animationen und Folienmaster werden nicht übernommen, Diagramme und SmartArt kommen nur als Text, Tabellen als Textzeilen. Schriften werden durch die des gewählten Themas ersetzt, und das alte .ppt-Format musst du zuerst als .pptx speichern.'),

      h2('Präsentation als Block im Text'),
      p('Du kannst eine Präsentation auch in eine normale Notiz einbetten: ', b('/Präsentation'), ' einfügen (oder ', b('/folien'), ', ', b('/keynote'), '). Im Text erscheint eine Karte mit der aktuellen Folie, Pfeilen zum Blättern und den Knöpfen ', b('Bearbeiten'), ' und ', b('Präsentieren'), '. Der Editor öffnet sich im Vollbild – mit Esc oder ', b('Fertig'), ' kommst du zurück.'),
      p('Gibt es schon Präsentationsnotizen, fragt dich ', b('/Präsentation'), ', ob du eine ', b('neue Präsentation'), ' anlegen oder eine ', b('vorhandene'), ' wählen willst. Eine gewählte Präsentation bleibt mit ihrer Notiz verbunden: Die Karte zeigt immer den aktuellen Stand, jede Änderung dort erscheint überall. Die Knöpfe heißen dann ', b('Öffnen'), ' und ', b('Präsentieren'), '.'),
      p('Eine Präsentationsnotiz lässt sich in andere Notizen verlinken; dort erscheint ihre erste Folie als Vorschau. Beim Export als Text, Markdown oder PDF landen Folientexte und Notizen als Abschnitte je Folie im Dokument, und die Suche findet sie ebenfalls (', b('ist:präsentation'), ' zeigt nur Präsentationen).'),
    ],
  }),
};

export default page;
