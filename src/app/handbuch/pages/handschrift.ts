import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, h2, kbd, note, p, table, tip, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'handschrift',
  title: 'Handschrift',
  parent: 'main',
  order: 46,
  section: 'learn',
  art: 'write',
  blurb: 'Mit Stift auf Seiten schreiben und zeichnen – wie in GoodNotes.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Eine Handschrift-Notiz ist ein eigener Notiztyp für Stift und Tablet: Du schreibst und zeichnest direkt auf Seiten, wie auf Papier. Sie liegt wie jede andere Notiz in deiner Seitenleiste, lässt sich taggen, teilen und synchronisieren.'),

      h2('Loslegen'),
      ul(
        [b('Ablage › Neue Handschrift'), ' im Menü, auch im mobilen Menü.'],
        ['In der Seitenleiste auf den Pfeil neben ', b('Neues Dokument'), ' klicken und ', b('Handschrift'), ' wählen.'],
        ['Über die Befehlspalette (', kbd('⌘K'), '): „Neue Handschrift“ tippen.'],
        ['Oder aus einer Vorlage: ', b('Handschrift'), ' im Vorlagen-Menü.'],
      ),
      p('Du bekommst eine leere Seite. Mit dem Stift schreibst du los, mit dem Finger blätterst und scrollst du. Neue Seiten legst du in der Seitenübersicht an.'),

      h2('Werkzeuge'),
      p('Die Werkzeugleiste oben hat alles, was du zum Schreiben brauchst:'),
      table(
        ['Werkzeug', 'Was es tut'],
        [b('Stift'), 'Kugelschreiber, Füller, Pinsel und Bleistift. Der Füller reagiert auf Druck, der Pinsel wird beim Ziehen breiter.'],
        [b('Textmarker'), 'Liegt unter der Schrift, damit du Text nicht verdeckst. Hältst du am Ende des Strichs kurz an, wird er gerade.'],
        [b('Radierer'), 'Löscht ganze Striche, genau an einer Stelle oder nur Textmarker – die Art wählst du in der Leiste.'],
        [b('Lasso'), 'Umrandet Striche und markiert sie. Du kannst sie verschieben, größer oder kleiner ziehen, die Farbe ändern, duplizieren, kopieren, einfügen und löschen.'],
        [b('Form'), 'Erkennt Linie, Rechteck, Ellipse und Dreieck. Mit jedem Stift: Am Ende des Strichs kurz stillhalten, dann wird er exakt.'],
        [b('Laserpointer'), 'Zeigt einen Punkt, der verblasst. Er wird nicht gespeichert.'],
        [b('Farben & Breite'), 'Mehrere Farben, dazu eine eigene Farbe, und Strichstärken. Der Textmarker hat eigene Farben und Breiten.'],
        [[b('Rückgängig'), ' / ', b('Wiederholen')], [kbd('⌘Z'), ' und ', kbd('⇧⌘Z'), '. Jeder Strich ist ein eigener Schritt.']],
      ),
      tip('Tasten auf dem Mac: P Stift, H Textmarker, E Radierer, L Lasso, S Form, O Laserpointer. Entf löscht die Auswahl, ⌘V fügt Kopiertes ein.'),

      h2('Stift & Finger'),
      ul(
        [b('Der Stift schreibt'), ': Apple Pencil oder ein anderer Stift zeichnet mit der Druckstärke, die er erkennt.'],
        [b('Der Finger scrollt'), ': Mit dem Finger blätterst du und verschiebst die Ansicht. Zwei Finger zoomen.'],
        [b('Sobald ein Stift erkannt wurde'), ', bleibt der Finger fürs Scrollen – auch wenn du mit dem Handballen über das Papier wischst.'],
        [b('Mit Finger zeichnen'), ': Der Knopf „Finger“ in der Leiste macht den Finger zum Stift – solange noch kein Apple Pencil benutzt wurde.'],
        [b('Am Mac'), ' zeichnest du mit Maus oder Trackpad. ', kbd('⌘'), ' oder ', kbd('Strg'), ' plus Scrollen zoomt.'],
      ),

      h2('Seiten & Vorlagen'),
      p('Jede Seite hat ein Papier, eine Größe und eine Ausrichtung.'),
      table(
        ['Einstellung', 'Auswahl'],
        [b('Vorlage'), 'Leer, Liniert, Eng liniert, Kariert, Gepunktet, Cornell'],
        [b('Größe'), 'A4, A5, US Letter, Quadrat'],
        [b('Ausrichtung'), 'Hoch oder Quer'],
        [b('Papierfarbe'), 'Für eine Seite oder für alle Seiten auf einmal'],
      ),
      p('Die ', b('Seitenübersicht'), ' zeigt alle Seiten als Miniaturen. Dort springst du zu einer Seite, duplizierst, verschiebst oder löschst sie und legst eine neue an.'),
      note('Cornell-Notizen haben einen Rand für Stichworte und einen Bereich für die Zusammenfassung – dieselbe Mitschreibmethode wie in der Vorlage ', b('Cornell-Notizen'), ' für Text.'),

      h2('Als Block im Text'),
      p('Du kannst Handschrift auch mitten in eine normale Notiz setzen: ', b('/Handschrift'), ' im Slash-Menü oder über die Blockleiste. Im Text siehst du eine Vorschau der aktuellen Seite, mit Pfeilen blätterst du durch die Seiten.'),
      p(b('Bearbeiten'), ' öffnet dieselbe Arbeitsfläche im Vollbild, mit allen Stiften, Seiten und Exporten. Mit ', kbd('Esc'), ' oder ', b('Fertig'), ' kommst du zurück in den Text.'),

      h2('Exportieren'),
      ul(
        [b('Seite als PNG'), ': Die aktuelle Seite als Bild, zum Teilen oder Einfügen.'],
        [b('Ganze Notiz als PDF'), ': Alle Seiten hintereinander.'],
        [b('Normale Exporte'), ' (HTML): Die Seiten erscheinen dort als Bilder.'],
        [b('Markdown und Text'), ': Handschrift taucht als Platzhalter auf, z. B. „[Handschrift: 3 Seiten]“.'],
      ),

      h2('Importieren'),
      p('Handschrift aus anderen Programmen holst du über ', b('Ablage → Importieren → Handschrift importieren …'), ' herein. Jede Datei wird eine eigene Handschrift-Notiz.'),
      ul(
        [b('Xournal++ und Xournal'), ' (.xopp, .xoj): Striche, Farben, Textmarker und Seitenvorlagen kommen mit.'],
        [b('InkML'), ' (.inkml): Alle Striche landen auf einer A4-Seite.'],
        [b('PDF'), ' (.pdf): Jede Seite wird ein Seitenhintergrund, auf dem du schreibst – Folien, Arbeitsblätter, Skripte. Tinten-Anmerkungen im PDF werden zu echten Strichen, die du bearbeiten kannst.'],
      ),
      p('Bei Xournal++ und InkML werden Bilder und Textfelder nicht übernommen, bei Xournal++ auch keine PDF-Hintergründe (dafür das PDF selbst importieren). Wie viele es waren, siehst du danach in der Zusammenfassung.'),
      note('GoodNotes, Notability und Apple Notizen speichern ihre Handschrift in eigenen, nicht offengelegten Formaten. Exportiere dort über „Als PDF exportieren“ und importiere das PDF hier: Der Hintergrund und eigene Seitenformate bleiben erhalten; die Schrift selbst ist dann Teil des Bildes und lässt sich nicht mehr einzeln bearbeiten.'),
      p(b('PDF in eine bestehende Notiz einfügen')),
      p('Öffne in der Handschrift ', b('Seite → PDF einfügen …'), ': Die Seiten des PDFs kommen hinter die aktuelle Seite, mit einem einzigen Rückgängig-Schritt. Über ', b('Seite → Hintergrund entfernen'), ' wird das PDF-Bild einer Seite wieder entfernt. Bei mehr als 200 Seiten fragt Mitschrift vorher nach.'),
      note('PDF-Seiten werden noch nicht zwischen Geräten abgeglichen: Das Bild liegt nur auf dem Gerät, auf dem du importiert hast. Deine Striche werden normal abgeglichen; auf anderen Geräten fehlt der Hintergrund, bis Dateien abgeglichen werden.'),

      h2('Sync'),
      p('Jeder Strich wird einzeln abgeglichen. Schreibst du auf zwei Geräten gleichzeitig, gehen beide Striche nicht verloren.'),

      h2('Was noch kommt'),
      p('Diese Dinge sind noch nicht da:'),
      ul(
        'Handschrift durchsuchen oder in Text umwandeln',
        'PDF-Seiten zwischen Geräten abgleichen',
        'Bilder und Textfelder auf Seiten',
        'Audio-Aufnahme zum Mitschreiben',
        'Abdeckband (Tape)',
        'Unendliches Whiteboard',
      ),
    ],
  }),
};

export default page;
