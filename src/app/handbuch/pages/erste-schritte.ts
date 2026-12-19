import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, figure, h2, h3, kbd, note, noteLink, ol, p, table, tip, tryIt, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'erste-schritte',
  title: 'Erste Schritte',
  parent: 'main',
  order: 10,
  section: 'start',
  art: 'start',
  blurb: 'Die Oberfläche, deine erste Notiz und die beiden Modi.',
  doc: () => ({
    type: 'doc',
    content: [
      p('In diesem Kapitel lernst du die Oberfläche von Mitschrift kennen und legst deine erste Notiz an. Danach weißt du, wo was ist – alles Weitere findest du in den folgenden Kapiteln.'),

      h2('Die Oberfläche im Überblick'),
      figure('anatomy', 'Die Block-Leiste rechts öffnest du bei Bedarf.'),
      p('Das Wichtigste sind diese drei Bereiche:'),
      ul(
        [b('Befehle'), ' – ', kbd('⌘K'), ' findet jeden Befehl samt Tastenkürzel, auch die Einstellungen. In der Mac-App stehen sie zusätzlich in der Menüleiste.'],
        [b('Seitenleiste'), ' links – neue Dokumente, die wichtigsten Ansichten und deine Notizen.'],
        [b('Arbeitsfläche'), ' in der Mitte – ein eigenes Blatt mit der geöffneten Notiz oder Ansicht. Darüber liegen die Tabs.'],
      ),

      h3('Die Seitenleiste'),
      p('Von oben nach unten findest du in der Seitenleiste:'),
      ul(
        [b('Mitschrift'), ' – ein Klick auf das Logo zeigt alle Dokumente, dort sucht die Lupe oben rechts (', kbd('⌘F'), ').'],
        [b('Neues Dokument'), ' – legt eine leere Notiz an. Fährst du mit der Maus darüber, öffnet der Pfeil die Vorlagen.'],
        [b('Alle Dokumente'), ' – die Startseite mit allen Notizen. Beim Überfahren erscheint der Knopf für den ', noteLink('verknuepfen', 'Graphen'), '.'],
        [b('Aufgaben'), ' – alle Aufgabenlisten aus deinen Notizen an einem Ort, direkt zum Abhaken.'],
        [b('Kalender'), ' – mehr dazu in ', noteLink('kalender', 'Kalender & Aufgaben'), '. Beim Überfahren erscheint der Knopf für die heutige Notiz.'],
        [b('Lernen'), ', ', b('Glossar'), ' und ', b('Handbuch'), ' – deine fälligen Karteikarten, deine Begriffe und diese Anleitung.'],
        [b('Vault-Name oben'), ' – öffnet die Einstellungen, dort findest du auch Dateien und Papierkorb.'],
        [b('Favoriten'), ' – Notizen, die du mit einem Stern markiert hast, stehen ganz oben.'],
        [b('Ordner'), ' – deine Notizen, in ', noteLink('organisieren', 'Ordnern'), ' sortiert. Neue liegen unter „Unsortiert“. Lieber eine einfache Liste? Der Pfeil oben in der Seitenleiste wechselt auf „Dokumente“. Unterseiten klappst du mit dem kleinen Pfeil auf und zu. Rechts neben der Überschrift filterst du nach einem Tag.'],
      ),
      p('Mit ', kbd('⌘B'), ' oder dem Symbol oben rechts in der Seitenleiste blendest du die Seitenleiste aus und wieder ein (', kbd('⌘B'), ' nur, solange kein Text markiert ist – sonst macht es den Text fett).'),

      h3('Alle Dokumente'),
      p('„Alle Dokumente“ ist deine Startseite: alle Notizen als Kacheln mit Titel und Textanfang. Oben kannst du sie anpassen:'),
      table(
        ['Einstellung', 'Was sie bewirkt'],
        [b('Suche'), 'Durchsucht Titel und Inhalt aller Notizen.'],
        [b('Gruppieren'), 'Keine Gruppen, nach Tags oder nach Datum (Heute, Gestern, Letzte 7 Tage …).'],
        [b('Sortieren'), 'Nach „Bearbeitet“, „Zuletzt angesehen“, „Erstellt“ oder „Name“ – jeweils auf- oder absteigend.'],
        [b('Größe S / M / L'), 'Wie groß die Kacheln sind.'],
        [b('Darstellung'), 'Raster, Mosaik (Kacheln unterschiedlich hoch) oder schlichte Liste.'],
        [b('Tags'), 'Ein Klick auf einen Tag zeigt nur noch Notizen mit diesem Tag.'],
      ),
      p('Über den Stern auf einer Kachel nimmst du eine Notiz in die Favoriten auf. Mitschrift merkt sich deine Einstellungen.'),

      h2('Deine erste Notiz'),
      ol(
        ['Klicke in der Seitenleiste auf ', b('Neues Dokument'), ' oder drücke ', kbd('⌥⌘N'), '.'],
        ['Tippe einen Titel, zum Beispiel „Geschichte – Französische Revolution“.'],
        ['Drücke ', kbd('↵'), ' – der Cursor springt in den Text darunter.'],
        ['Schreib einfach los. Tippe ', b('/'), ' in einer leeren Zeile, um einen Block wie eine Liste, Tabelle oder Karteikarten einzufügen.'],
      ),
      p('Unter dem Titel siehst du die Tag-Zeile. Mit dem Plus fügst du Tags wie Schulfächer hinzu – mehr dazu in ', noteLink('organisieren', 'Notizen organisieren'), '.'),
      note('Es gibt keinen Speichern-Knopf: Mitschrift speichert jede Änderung sofort. Neue Notizen, in die du gar nichts geschrieben hast, räumt Mitschrift beim nächsten Start wieder weg, damit sich keine leeren Entwürfe ansammeln.'),

      h3('Die Kopfleiste einer Notiz'),
      p('Über jeder geöffneten Notiz liegt eine schmale Leiste:'),
      ul(
        [b('Seitenleisten-Symbol'), ' oben in der Seitenleiste (ausgeblendet: links neben den Tabs) – blendet sie ein oder aus.'],
        [b('Speicher-Punkt'), ' – zeigt, ob alles gespeichert ist. Fährst du mit der Maus darüber, steht dort „Gespeichert“, „Speichert …“ oder – falls etwas schiefgeht – „Nicht gespeichert – wird erneut versucht“.'],
        [b('Bearbeiten / Lernen'), ' in der Mitte – schaltet zwischen Schreiben und Üben um (siehe unten).'],
        [b('Zoom-Anzeige'), ' – erscheint nur, wenn du das Dokument vergrößert oder verkleinert hast. Ein Klick setzt auf 100 % zurück.'],
        [b('Präsentieren'), ' – zeigt die Notiz als Folien im Vollbild (', noteLink('praesentieren', 'Präsentieren'), ').'],
        [b('Blöcke & Format'), ' rechts – öffnet die Block-Leiste mit den Reitern Einfügen, Format und Info.'],
      ),

      h2('Bearbeiten und Lernen'),
      p('Jede Notiz hat zwei Modi. Im Modus ', b('Bearbeiten'), ' schreibst und gestaltest du. Im Modus ', b('Lernen'), ' ist die Notiz schreibgeschützt, und die Lernblöcke werden zu Übungen: Lücken werden zu Eingabefeldern, Karteikarten lassen sich umdrehen, Quiz auswerten und Aufklapp-Blöcke mit Frage starten zugeklappt. Umschalten kannst du oben in der Mitte oder mit ', kbd('⌃⌘E'), ' (Bearbeiten) und ', kbd('⌃⌘L'), ' (Lernen). Alles dazu steht im Kapitel ', noteLink('lernmodus', 'Lernmodus'), '.'),

      h2('Alles finden mit ⌘K'),
      p('Die wichtigste Abkürzung überhaupt: ', kbd('⌘K'), ' öffnet in der Mitte des Fensters eine Suche, die fast alles kann. Sie findet:'),
      ul(
        [b('Notizen'), ' – nach Titel und Volltext, mit einem Textausschnitt rund um den Treffer.'],
        [b('Blöcke'), ' – zum direkten Einfügen in die offene Notiz.'],
        [b('Befehle & Einstellungen'), ' – jeden Menüpunkt, zum Beispiel „Dunkel“, „Präsentieren“ oder „Backup“.'],
        [b('Glossar-Begriffe'), ' und ', b('Handbuch-Seiten'), '.'],
      ),
      tip('Wenn du einen Befehl suchst, aber nicht weißt, in welchem Menü er steckt: einfach ', kbd('⌘K'), ' drücken und ein Stichwort tippen.'),
      tryIt('palette', 'Jetzt ausprobieren', 'Tipp zum Beispiel „Dunkel“ oder „Präsentieren“.'),

      h2('Mitschrift als App installieren'),
      p('Unten in der Seitenleiste findest du den Knopf ', b('App installieren'), '. Dort wählst du, wie du Mitschrift haben möchtest – dein System ist schon vorausgewählt:'),
      ul(
        [b('Desktop-App'), ' für macOS, Windows oder Linux: ein eigenes Programm, das deine Notizen auf Wunsch als Dateien in einem Ordner speichert.'],
        [b('Web-App'), ' direkt aus dem Browser, ohne Download – auch auf iPhone, iPad und Android. In Safari geht das über „Ablage → Zum Dock hinzufügen“ bzw. „Teilen → Zum Home-Bildschirm“.'],
      ),
    ],
  }),
};

export default page;
