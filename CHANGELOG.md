# Changelog

Was sich in Mitschrift geändert hat, neueste Version zuerst.

## 1.5.2

Verbundene KI-Agenten können deine Notizen jetzt nicht nur ergänzen, sondern auch ändern und einordnen.

### Verbinden
- **Agenten können Notizen einordnen:** Verbundene KI-Agenten ändern Titel und Tags, verschieben Notizen in Ordner und legen neue gleich im richtigen Ordner an. Sie sehen dafür, in welchem Ordner eine Notiz liegt. Schreiben geht nur mit „Schreiben erlauben“.
- **Agenten können Stellen ersetzen:** Verbundene KI-Agenten können jetzt einzelne Stellen in einer Notiz ändern oder löschen, statt nur unten anzuhängen. Das geht bei offener App und nur mit „Schreiben erlauben“. Würde dabei Gestaltung verloren gehen, die Markdown nicht kennt, wird nichts geändert.

## 1.5.1

Feinschliff: ein aufgeräumter Ordner-Dialog, eine Pipette für die eigene Farbe, und das Fenster bleibt am Desktop stehen.

### Ordner
- **Aufgeräumter Ordner-Dialog:** Beim Anlegen und Bearbeiten eines Ordners steht das Symbol jetzt direkt vor dem Titel in derselben Zeile. Die Farben liegen als kleine Kreise im Dialog, ohne eigenes Menü. Die Symbolauswahl und die Beschreibung öffnen sich darüber, der Dialog verschiebt sich dabei nicht mehr.

### Darstellung
- **Neues Zeichen für „Eigene Farbe“:** Statt des bunten Rings steht überall eine Pipette, im Ordner-Dialog, in den Einstellungen, bei Text- und Markerfarben, in der Handschrift und bei SVG-Grafiken.

### Behoben
- **Ungleiche Abstände am Handy:** Zwischen Aufzählungen, nummerierten Listen, Aufgaben, Textzeilen und im Aufklapp-Block waren die Zeilen mal dichter, mal weiter auseinander. Jetzt ist der Abstand überall gleich, und Aufgaben-Kästchen stehen bündig mit den anderen Blöcken. Am Computer ändert sich nichts.
- **Fenster ließ sich überscrollen:** In der Mac-App und im Desktop-Browser federte die ganze Ansicht samt Seitenleisten in alle vier Richtungen. Das Fenster steht jetzt fest, die Bereiche darin scrollen wie bisher. In Chrome und Edge entfällt damit das Zurückblättern per Zwei-Finger-Wischen.

## 1.5.0

Tabellen lassen sich frei anpassen, Aufgaben in einem Zug abhaken, und beim Ziehen spürst du, wo etwas einrastet.

### Aufgaben
- **Ruhigere Aufgabenlisten:** „Fällig …“ steht nicht mehr hinter jeder Aufgabe. Es erscheint unter der Maus oder in der Zeile, in der du gerade schreibst (am Handy: antippen). Gesetzte Daten bleiben immer sichtbar. Auch bei Unteraufgaben steht das Feld jetzt am rechten Rand statt eingerückt.
- **Mehrere Aufgaben in einem Zug abhaken:** Auf ein Kästchen drücken und über die Zeilen darunter oder darüber ziehen, mit der Maus oder dem Finger. Alle bekommen denselben Stand wie das erste, Zurückziehen nimmt Zeilen wieder heraus, und ⌘Z macht den ganzen Zug auf einmal rückgängig.
- **Kästchen leichter treffen:** Die Klickfläche ist jetzt deutlich größer als das Kästchen, am Handy und Tablet ist auch das Kästchen selbst größer. Ein Klick darauf setzt weder den Cursor um noch öffnet er die Bildschirmtastatur.

### Tabellen
- **Spalten und Zeilen verschieben:** Über jeder Spalte und neben jeder Zeile sitzt jetzt ein Griff. Ziehen verschiebt die ganze Spalte oder Zeile, ein Klick darauf öffnet ein Menü zum Einfügen, Duplizieren, Leeren und Löschen. Dieselben Befehle stehen in der Optionsleiste und im Rechtsklick-Menü. Mit der Maus am rechten oder unteren Rand wechselt der Griff auf diese Seite, und das Menü öffnet sich nah am Zeiger, möglichst neben der Tabelle statt darüber. Ist eine Tabelle breiter als der Text, läuft die abgeschnittene Kante weich aus; über dem Block-Griff oder bei markiertem Block klappt sie über den Textrand hinaus ganz auf.
- **Breite und Höhe einzeln einstellen:** Die rechte Kante der letzten Spalte macht die Tabelle breiter oder schmaler. Eine Linie dazwischen hält die Tabelle auf Seitenbreite, solange die Spalten rechts Platz abgeben können. Passt die Tabelle nicht mehr auf die Seite, scrollt sie seitlich. Neu sind eine einstellbare Zeilenhöhe sowie „Spalten gleich breit“ und „An Seitenbreite anpassen“ unter „Tabelle“. Die Breite folgt beim Ziehen gleichmäßig der Mausbewegung und rastet auf der Textbreite kurz ein.
- **Zellen verbinden:** Mehrere markierte Zellen fasst „Verbinden“ in der Optionsleiste zusammen, „Zelle teilen“ trennt sie wieder. Neu ist auch eine Kopfspalte.
- **Zellen direkt anklicken:** Am Computer setzt der erste Klick jetzt den Cursor in die Zelle, und Ziehen wählt sofort mehrere Zellen aus. Die ganze Tabelle markierst du mit einem Klick auf den Block-Griff (sechs Punkte) links – das geht auch bei allen anderen Blöcken.
- **Bedienung am Handy und Tablet:** Ein Tipp setzt den Cursor direkt in die Zelle. Verschieben, Breite ändern und Zellen auswählen (am runden Punkt an der Zellecke) gehen mit dem Finger, die Menüs öffnen sich als Blatt von unten.

### Haptisches Feedback
- **Spürbares Einrasten beim Ziehen:** Ein kurzer Tick, wenn beim Ziehen etwas Neues greift: bei Aufgaben-Kästchen, sobald sich ein Haken ändert, in Tabellen beim Verschieben, bei der Zellauswahl und beim Einrasten auf Textbreite, beim Verschieben von Blöcken und Folien an jeder neuen Einfügestelle, an Hilfslinien und Drehwinkeln im Präsentationseditor, bei den Rastgrößen von Bildern, bei 45°-Linien in SVG-Grafiken und bei der Formerkennung in der Handschrift. Spürbar in der Mac-App (Force-Touch-Trackpad) und, wo die Stelle mit dem Finger bedienbar ist, auf Android; Browser auf dem Mac sowie iPhone und iPad lassen das nicht zu.

### Behoben
- **Haken sprang zurück:** Ein Klick auf ein Kästchen markierte erst die Zeile, und das Häkchen verschwand sofort wieder. Jetzt wird beim ersten Klick abgehakt.
- **Seite „Aufgaben“:** Das Kästchen sprang kurz zurück, bis gespeichert war, und bei zwei schnellen Klicks im selben Dokument konnte ein Haken verloren gehen.
- **Lösch-Nachfrage beim Sync:** Wurde eine Tabelle, ein Whiteboard oder ein anderer geschützter Block auf einem Gerät gelöscht, fragte auch jedes andere Gerät mit derselben Notiz nach – und „Abbrechen“ holte den Block dort zurück. Jetzt fragt nur das Gerät, auf dem du löschst; überall sonst verschwindet der Block still.
- **Mac: kein Passwort-Dialog mehr nach jedem Update.** macOS fragte nach jeder neuen Version mehrfach nach dem Passwort für den Schlüsselbund. Geräteschlüssel, Anmeldung und Zugangsdaten liegen auf dem Mac jetzt in einer Datei im App-Ordner, die nur dein Benutzerkonto lesen kann. Beim Umzug fragt macOS ein letztes Mal, einmal für jeden vorhandenen Eintrag (Geräteschlüssel, Anmeldung, GitHub …): jeweils „Immer erlauben“ wählen. Wer danach zu einer älteren Version zurückgeht, muss sich neu anmelden und Sync neu entsperren.
- Am Handy lag die Optionsleiste hinter der Bildschirmtastatur, bei Tabellen und allen anderen Blöcken. Sie bleibt jetzt sichtbar.
- Beim Export als Markdown, Text oder RTF rutschten Zellen neben einer verbundenen Zelle in die falsche Spalte. HTML und PDF übernehmen jetzt außerdem die eingestellten Spaltenbreiten und Zeilenhöhen.

## 1.4.0

Zwei neue Notizarten: Präsentationen mit frei gestalteten Folien und Handschrift für Stift und Tablet. Beide sind gleich aufgebaut – Werkzeuge oben, Folien oder Seiten links, Einstellungen in der rechten Seitenleiste – und lassen sich auch als Block in normale Notizen setzen.

### Tablet und Handy
- **Werkzeugleiste passt sich an:** Beide Notizarten funktionieren auf Tablet und Handy im Hoch- und Querformat. Wird es eng, fasst die Leiste Farben und Breiten zu einem Knopf zusammen; „Präsentieren“ und „Fertig“ bleiben immer erreichbar.
- **Mehr Platz zum Arbeiten:** Auf dem Tablet liegen die Einstellungen über der Arbeitsfläche, statt sie schmaler zu machen. Im Querformat am Handy rücken Titel und Vorschaubilder zusammen, damit Seite oder Folie groß bleibt. Die Referentenansicht zeigt im Hochformat die Folie oben und Uhr und Notizen darunter.

### Präsentationen
- **Neue Notizart Präsentation:** Folien mit Textfeldern, Formen und Bildern frei gestalten, wie in Keynote. Anlegen geht über Ablage → Neue Präsentation, den Pfeil neben „Neues Dokument“ oder die Befehlspalette. Themen ändern Farben und Schriften aller Folien auf einmal.
- **Übergänge und Aufbauten:** Jede Folie bekommt ihren eigenen Übergang, Elemente erscheinen auf Wunsch Schritt für Schritt. „Magisch bewegen“ lässt gleiche Objekte von einer Folie zur nächsten fließen, samt Größe, Farbe und Form.
- **Vorführen:** Im Vollbild mit Laserpointer, Folienübersicht und schwarzem Bildschirm. Die Referentenansicht zeigt dir in einem eigenen Fenster die nächste Folie, deine Notizen und die Laufzeit.
- **Importieren:** Ablage → Importieren → Präsentation … liest PowerPoint (.pptx) und OpenDocument (.odp) ein, Keynote nur eingeschränkt. Texte, Formen, Linien, Bilder und Referentennotizen bleiben bearbeitbar; Animationen und Folienmaster kommen nicht mit.
- **Als Block im Text:** `/Präsentation` setzt eine Folienkarte in eine normale Notiz. Sie kann auch auf eine vorhandene Präsentation zeigen und bleibt dann immer auf deren Stand.
- **KI-Agenten:** Verbundene Agenten können Präsentationen lesen und, wenn du das Schreiben erlaubst, anlegen und ändern.

### Handschrift
- **Neue Notizart Handschrift:** Schreiben und Zeichnen direkt auf Seiten, wie in GoodNotes. Anlegen geht über Ablage → Neue Handschrift, den Pfeil neben „Neues Dokument“ oder die Befehlspalette; in Seitenleiste und Suche steht sie mit einem Stift-Symbol (`ist:handschrift`).
- **Werkzeuge:** Kugelschreiber, Füller, Pinsel und Bleistift, dazu ein Textmarker, der unter der Schrift liegt. Radierer (ganze Striche, genau oder nur Textmarker), Lasso zum Verschieben, Skalieren, Färben und Kopieren sowie ein Formwerkzeug für Linie, Rechteck, Ellipse und Dreieck. Jeder Strich lässt sich einzeln mit ⌘Z zurücknehmen.
- **Stift und Finger:** Der Apple Pencil schreibt mit Druckstärke, der Finger scrollt, zwei Finger zoomen. Sobald ein Stift erkannt wurde, bleibt der Finger beim Scrollen, und der Handballen wird ignoriert. Am Mac zeichnen Maus und Trackpad; Tasten P, H, E und L wechseln die Werkzeuge.
- **Seiten und Papier:** Leer, Liniert, Eng liniert, Kariert, Gepunktet und Cornell in A4, A5, US Letter oder Quadrat, hoch oder quer. Eingestellt wird das rechts unter „Seite“. In der Seitenleiste links sortierst du Seiten durch Ziehen um, duplizierst und löschst sie.
- **Vorführen:** „Präsentieren“ zeigt die Seiten einer Handschrift im Vollbild, mit Pfeiltasten, Wischen und Laserpointer.
- **Als Block im Text:** Über `/Handschrift` lässt sich Handschrift auch in normale Notizen einbetten. Im Text erscheint eine Vorschau der aktuellen Seite mit Blättern; „Bearbeiten“ öffnet die volle Arbeitsfläche im Vollbild, „Fertig“ oder Esc schließt sie wieder.
- **Export:** Unter Ablage → Exportieren die ganze Notiz als PDF oder HTML, die aktuelle Seite als PNG oder SVG. In Markdown und Text steht für einen Handschrift-Block der Platzhalter „[Handschrift: N Seiten]“.
- **Sync:** Jeder Strich wird einzeln abgeglichen, sodass sich gleichzeitiges Schreiben auf zwei Geräten nicht gegenseitig überschreibt. Handschrift wird noch nicht durchsucht und nicht in Text umgewandelt.
- **Importieren:** Ablage → Importieren → Handschrift … liest Xournal++ (.xopp), Xournal (.xoj), InkML (.inkml) und PDF ein. Striche, Farben, Textmarker und Papier kommen mit; was nicht übernommen wurde, steht danach in der Zusammenfassung. Am Handy steht der Eintrag unter „Mehr“.
- **PDF beschriften:** Jede PDF-Seite wird ein Seitenhintergrund im Originalformat, auf dem du schreibst; Tinten-Anmerkungen im PDF werden zu echten Strichen. In einer bestehenden Handschrift fügt rechts Seite → PDF einfügen … die Seiten hinter der aktuellen ein. Die Hintergründe liegen vorerst nur auf dem Gerät, auf dem du importiert hast.

### Sync
- **Tags mit Name und Farbe:** Tags werden jetzt samt Name und Farbe abgeglichen; gleichnamige Tags von zwei Geräten werden zu einem. Dafür brauchen alle Geräte die neue Version.

### Behoben
- App und Web-Version blieben beim Sync seit dem 18.12. offline. Der Sync verbindet sich wieder.
- Bei gezoomtem Dokument sitzt der Cursor wieder an der richtigen Stelle.

## 1.3.1

Notizen lassen sich in der Seitenleiste leichter einsortieren und auch mehrere auf einmal verschieben.

### Seitenleiste
- **Mehrere Notizen auswählen:** ⌘-Klick (Windows: Strg-Klick) nimmt Notizen zur Auswahl dazu, ⇧-Klick wählt einen Bereich. Ausgewählte Notizen lassen sich zusammen in einen Ordner oder unter eine andere Notiz ziehen. Escape hebt die Auswahl auf. Neue Tabs öffnest du jetzt mit einem Mausrad-Klick oder „In neuem Tab öffnen“ im Kontextmenü.
- **Menü für mehrere Notizen:** Ein Rechtsklick auf die Auswahl zeigt nur, was für alle zusammen geht, jeweils mit Anzahl: „5 in neuen Tabs öffnen“, „5 zu Favoriten“, „5 in Ordner verschieben“ und „5 in den Papierkorb …“. Vor dem Löschen fragt Mitschrift einmal für alle nach.
- **Ziehen in Ordner:** Lässt du eine Notiz am oberen oder unteren Rand einer anderen Notiz los, landet sie daneben im selben Ordner (bzw. unter derselben Hauptnotiz). Nur in der Mitte wird sie zur Unterseite. So erreichst du einen Ordner auch, wenn seine Kopfzeile weggescrollt ist; der Zielordner wird beim Ziehen hervorgehoben.
- **Ruhigere Animation:** Beim Verschieben wackeln die anderen Notizen nicht mehr. Die neue Zeile wächst, während die alte schrumpft.

### Behoben
- Der Text der Notizen in der Seitenleiste lässt sich nicht mehr versehentlich markieren.
- Verschiebst du eine Notiz über das Menü in einen zugeklappten Ordner, bleibt er zu.

## 1.3.0

Notizen lassen sich jetzt in Ordnern organisieren, mit eigenem Symbol und eigener Farbe und auf allen Geräten gleich. Dazu kommt Text aus Craft vollständig an.

### Ordner
- **Notizen in Ordnern:** Die Seitenleiste zeigt deine Notizen jetzt in Ordnern, auch Ordner in Ordnern sind möglich. Jeder bekommt Namen, Symbol, Farbe und auf Wunsch eine Beschreibung. Was keinen Ordner hat, liegt unter „Unsortiert“.
- **Einsortieren:** Notizen und Ordner in der Seitenleiste ziehen oder „In Ordner verschieben“ im Kontextmenü und unter Ablage wählen. Unterseiten ziehen mit ihrer Hauptnotiz um. Löschst du einen Ordner, bleibt sein Inhalt erhalten.
- **Ansicht wechseln:** In den Optionen der Seitenleiste stellst du unter „Zeigen“ zwischen „Ordner“ (Standard) und der bisherigen Liste „Dokumente“ um.
- **Finden:** „Alle Dokumente“ lässt sich nach Ordnern gruppieren, die Suche versteht `ordner:mathe` und `ordner:ohne`. Über dem Titel einer Notiz steht, in welchem Ordner sie liegt.
- **Import:** Ordner aus Obsidian oder Notion werden zu Ordnern statt zu Tags. Früher importierte Notizen behalten ihre Tags.
- **Sync:** Ordner sehen auf allen Geräten gleich aus. Name, Symbol, Farbe und Beschreibung werden verschlüsselt abgeglichen, auch leere Ordner. Dafür muss auf allen Geräten die neue Version laufen.

### Behoben
- **Einfügen aus Craft:** Aus Craft kopierte Notizen verloren beim Einfügen Bilder (nur „Image.png“ als Text), Überschriften und Tabellen, und a), b), c) wurden als eigene Nummern weitergezählt. Liefert eine App neben dem formatierten Text auch Markdown mit, nimmt Mitschrift jetzt das Markdown. Das gilt für ⌘V und für „Einsetzen“ im Menü; Text von Webseiten und aus Word kommt an wie bisher.
- **Prozentzeichen in Formeln:** In eingefügten Formeln wie `$x = a*100%$` verschwand das Prozentzeichen. Jetzt bleibt es stehen.

## 1.2.0

Sync ist keine Beta mehr, Anmelden geht mit Passkey und in der Desktop-App über den Browser. Dazu eine eigene Seite „Verbinden“ und ein Assistent unten rechts (Beta).

### Konto & Sync
- **Sync ohne Beta:** Der Schalter „Sync (experimentell)“ ist weg, Konto und Sync sind immer da. Ohne Konto spricht die App nicht mit dem Server.
- **Mit Passkey anmelden:** Knopf „Mit Passkey anmelden“ im Anmeldedialog, Passkeys verwalten unter Einstellungen → Konto. Neue Passkeys melden sich per Mail.
- **Desktop-App: Anmelden im Browser.** „Im Browser anmelden“ öffnet den gewohnten Browser, dort bestätigt man Gerät und Ort, die App meldet sich danach von selbst an.
- **Randnotizen und Kommentare** werden jetzt zwischen Geräten und in geteilten Notizen abgeglichen.
- E-Mail-Adresse ändern braucht jetzt einen Code an die alte und an die neue Adresse; andere Sitzungen werden danach abgemeldet.

### Verbinden
- Die Konnektoren haben eine eigene Seite **Verbinden** mit bewegtem Sternenhimmel (im hellen Theme ein Morgenhimmel). Zu finden in der Seitenleiste und unter „Ansicht“.
- **KI-Agenten sehen nur, was du freigibst:** alle Dokumente, ausgewählte Dokumente (mit Unterseiten) oder nur Tagesnotizen. Was ein Agent selbst anlegt, ist mit freigegeben.

### Assistent (Beta)
- Ein Chat unten rechts statt des alten KI-Dialogs, mit den Modi Hilfezentrum, Lernen und Schreiben. Er kennt die offene Notiz und das Handbuch.
- Vorschläge kommen als Karte mit „In Notiz einfügen“ oder „Als neue Notiz“, nie ungefragt. Rechtschreibung und Stil verbessert er als Korrektur-Block.
- Einschalten unter Verbinden → KI in Mitschrift → „Assistent (Beta)“. ⌥⌘A öffnet ihn.

### Mac-App
- PDF-Export und „Drucken …“ funktionieren, ebenso „Diese Seite drucken“ im Handbuch.
- Der Wiederherstellungsschlüssel lässt sich herunterladen, Anhänge und Links öffnen in der passenden App.
- Rückfragen (Lernstand zurücksetzen, Sync beitreten, Suche speichern) erscheinen wieder.

### Behoben
- Eine Notiz nur zu öffnen, ändert ihr Bearbeitungsdatum nicht mehr.
- Auf dem Handy kommt man aus der Bibliothek wieder zur Seitenleiste.
- Der Pfeil neben den Leisten-Knöpfen sitzt wieder mittig.
- Bleibt die Web-App auf einer alten Version hängen (so geschehen in Safari), setzt sie sich selbst zurück und lädt die neue.

### Hinter den Kulissen
- Sicherheits-Prüfung von Anmeldung, Sync und Zahlungen mit vielen kleinen Härtungen.
- Die Datenschutzerklärung beschreibt Passkeys, die App-Anmeldung, die neuen Mails und Limits.

## 1.1.1

Eine neu gebaute Block-Leiste und ein Handbuch, das jede Funktion vorführt.

### Block-Leiste
- **Einfügen** neu sortiert: Blöcke stehen in Gruppen (Text, Struktur & Daten, Medien, Diagramme, Lernen, Überarbeiten). Verwandte Blöcke – etwa die fünf Hinweis-Kästen oder die Trennlinien – teilen sich eine Karte mit kleinen Vorschaubildern.
- Alle Vorschaubilder neu gezeichnet, passend zu jedem Farbschema.
- Suche oben in der Leiste: Enter fügt den ersten Treffer ein, Esc leert sie. Darunter die zuletzt benutzten Blöcke. Gruppen lassen sich einklappen.
- **Format** neu aufgebaut: Abschnitte für Absatzstil, Text, Absatz, Textfarbe und Marker. Fett, Kursiv & Co. als klare Zeichen, dazu „Formatierung entfernen“.

### Handbuch
- Jede Seite zeigt, was sie beschreibt: echte Randnotizen und Kommentare im Rand, die Seite als Präsentation, Aufgaben mit Datum, Karteikarten, Quiz, Zuordnen und Reihenfolge zum Durchspielen.
- Knöpfe „Ausprobieren“ öffnen die echte Funktion – Suche, Schnellerfassung, Fokus-Modus, Drucken, Kalender, Graph oder die passenden Einstellungen. Selbst ändern sie nichts.
- Die Leiste oben ist weg. Lernmodus und Präsentieren starten mit einem Knopf auf der Seite, der beim Scrollen stehen bleibt – genau wie die Navigation links.
- Die Beispiele handeln jetzt von Geschichte statt Biologie.

### Behoben
- Der Reiter „Info“ in der Block-Leiste wird nicht mehr abgeschnitten.

### Hinter den Kulissen
- Die Mac-App wird jetzt direkt auf GitHub gebaut und mit dem festen Zertifikat signiert. Ein Release erscheint erst, wenn alle Systeme fertig sind.

## 1.0.1

- **macOS:** Fragt das System nach dem Schlüsselbund („Mitschrift-WebCrypto-Hauptschlüssel“), erklärt die App das jetzt in einem Hinweis. Bei Ablehnung warnt sie, dass Konto und Sync auf diesem Gerät aus bleiben. Die Notizen sind davon nicht betroffen.
- **macOS:** Die Ordner-Abfragen (Schreibtisch, Dokumente, Downloads) sagen jetzt, wofür Mitschrift den Zugriff braucht.
- **macOS:** Die App ist jetzt mit einem festen Zertifikat signiert. Nach diesem Update fragt macOS noch einmal nach Schlüsselbund und Ordnern, bei späteren Updates mit „Immer erlauben“ nicht mehr.
- Wird der Schlüsselbund-Zugriff verweigert, bleibt der Schlüssel dieses Geräts erhalten, statt ersetzt zu werden.

## 1.0.0

Die erste große Version: aufgeräumte Oberfläche, Einstellungen als eigene Seite und ein neues Handbuch.

### Oberfläche
- Seitenleisten liegen ohne Rahmen auf dem Hintergrund, die Notiz ist ein eigenes Blatt.
- Oben eine Zeile mit festem Home-Platz und Dokument-Tabs: mit Animation, Vorschau beim Überfahren und × auf dem Icon. Präsentieren, geteilte Ansicht, Zoom und Block-Leiste sitzen oben rechts.
- Neue Ansicht **Aufgaben**: alle Aufgaben aus allen Notizen an einem Ort, direkt zum Abhaken.
- **Alle Dokumente** mit einer kompakten Leiste: Ansicht (Raster, Mosaik, Liste), Sortieren, Gruppieren und eine Suche statt zwei. ⌘F öffnet sie, gespeicherte Suchen führen dorthin.
- Seitenleiste kompakter, Leisten-Icons im Stil von macOS, eine Unteroption an jedem Leisten-Knopf (Fokus, Gliederung, Anpassen, Kommentare).
- Oben in der Seitenleiste steht der Name des offenen Vaults, daneben Wolke (Sync) oder App-Speicher. Ein Klick öffnet die Einstellungen.
- In der Mac-App stehen Logo und Vault-Name unter den Fensterknöpfen.
- Auf dem Handy ein kürzeres Menü nach Zweck: Neu, Diese Notiz, Lernen, Mehr.

### Einstellungen
- Eigene Seite statt Dialog, im Stil der Claude-App. Die Bereiche stehen mit Icons in der linken Seitenleiste, die sich dafür zur Seite schiebt.
- Neuer Bereich **Vault** ganz oben: eigenes Bild, Name, Speicherort und Backup. Dazu Sync, Dateien, Papierkorb und alle Vaults, direkt in den Einstellungen.
- Akzentfarbe frei wählbar (Auto, neun Vorgaben oder eigene Farbe), Cursor-Blinken als ein Regler.
- „Menüleiste“: Die eigene Menüleiste lässt sich im Browser wieder einblenden.
- Impressum und Datenschutz sind aus der Seitenleiste in die Einstellungen gezogen.
- Die Vault-Verwaltung öffnet als kleines Fenster.

### Handbuch
- Neu gegliedert und bebildert: Startseite mit Themenkarten, eigene Illustrationen.
- Neue Kapitel: Suchen & Tabs, Vorlagen & Schnellerfassung, KI & Konnektoren.
- Die Seiten öffnen im normalen Editor, mit Umschalter Bearbeiten/Lernen. Gespeichert wird dabei nichts.
- Neue Willkommensnotiz „Hier geht’s los“.

### Installieren
- Neuer Dialog: System als Auswahl, ein gezeichnetes Fenster je System, Download mit Version und Größe.

### Behoben
- Ist ein gemerkter Ordner für die App nicht mehr freigegeben, fragt Mitschrift nach dem Zugriff, statt einen Fehler zu zeigen.
- Keine Linie mehr oben in der Seitenleiste beim Scrollen.

## Frühere Versionen

| Version | Inhalt |
|---|---|
| 0.9.0 | Sync pro Vault, Teilen pro Notiz und Ordner, klarerer Sync-Zustand |
| 0.8.0 | Sync in der Desktop-App, Schalter „Sync (experimentell)“, Anmeldung im Schlüsselbund |
| 0.7.0 | Konnektoren (KI-Agenten, KI-Assistent, Programme), KI-Lernstoff, neue Text-Toolbar |
| 0.6.1 | Große Notizmengen (20.000) laufen flüssig |
| 0.2.0 – 0.6.0 | Erste Desktop-Versionen, automatische Updates ab 0.3.0 |
