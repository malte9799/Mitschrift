# Changelog

Was sich in Mitschrift geändert hat, neueste Version zuerst.

## 1.1.0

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
