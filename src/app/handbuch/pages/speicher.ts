import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, codeBlock, figure, h2, h3, note, noteLink, ol, p, tip, tryIt, ul, warning } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'speicher',
  title: 'Speicherort & Datensicherheit',
  parent: 'main',
  order: 120,
  section: 'data',
  art: 'storage',
  blurb: 'Wo deine Notizen liegen und wie sie sicher bleiben.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Mitschrift ist „local-first“: Deine Notizen liegen auf deinem Gerät – nicht auf einem fremden Server. Es gibt kein Konto, kein Passwort und niemanden, der mitliest. Das bedeutet aber auch: Du bist selbst dafür verantwortlich, deine Daten zu sichern. Dieses Kapitel erklärt, wo sie liegen und wie du sie schützt.'),

      figure('places'),

      h2('Zwei Speicherorte'),
      p('Unter ', b('Mitschrift → Speicherort'), ' in der Menüleiste wählst du, wo deine Notizen liegen:'),
      h3('Browser-Speicher (Standard)'),
      p('Die Notizen liegen in einer Datenbank deines Browsers. Das funktioniert überall – in Chrome, Edge, Firefox und Safari, am Computer wie auf dem Tablet – und ohne jede Einrichtung.'),
      ul(
        'Jeder Browser hat seinen eigenen Speicher. Notizen, die du in Chrome schreibst, siehst du in Safari nicht.',
        ['Löschst du die ', b('Website-Daten'), ' bzw. den ', b('Verlauf samt Cookies und Website-Daten'), ' deines Browsers, sind auch die Notizen weg.'],
      ),
      h3('Ordner auf deinem Computer'),
      p('In ', b('Chrome'), ' und ', b('Edge'), ' am Computer kannst du stattdessen einen ', b('Ordner'), ' wählen – etwa in deinem Dokumente-Ordner oder in einem Cloud-Ordner wie iCloud Drive, OneDrive oder Dropbox. Jede Notiz liegt dann als Datei in diesem Ordner:'),
      codeBlock('plaintext', 'Mein Ordner/\n├─ Weimarer Republik.md ← lesbare Kopie als Markdown\n├─ Anhänge/            ← Bilder und Dateien\n└─ .mitschrift/        ← versteckt: die Notizen selbst, Tags, Glossar, Termine'),
      ul(
        [b('Die .md-Datei'), ' ist eine lesbare Kopie, die du in anderen Programmen öffnen und durchsuchen kannst. Mitschrift liest sie nie zurück – Änderungen daran gehen also nicht in die Notiz über.'],
        [b('Der versteckte Ordner .mitschrift'), ' enthält die eigentlichen Notizen (verlustfrei mit allen Blöcken) und alles andere, was nur Mitschrift braucht. Im Finder siehst du ihn mit ⇧⌘. (Punkt).'],
        [b('Änderungen von außen'), ' – etwa durch die Synchronisation deines Cloud-Ordners – erkennt Mitschrift und lädt sie automatisch.'],
      ),
      ol(
        ['Wähle ', b('Mitschrift → Speicherort → Ordner wählen …'), '.'],
        'Such einen Ordner aus und erlaube den Zugriff.',
        'Mitschrift fragt, ob deine bisherigen Notizen in den Ordner übernommen werden sollen. Enthält der Ordner schon Mitschrift-Notizen, werden beide zusammengeführt – bei gleichen Notizen gewinnt die neuere Fassung.',
      ),
      h3('Ordner mit vorhandenen Markdown-Dateien (z. B. Obsidian-Vault)'),
      p('Öffnest du einen Ordner, in dem schon ', b('.md-Dateien'), ' liegen – etwa einen Obsidian-Vault –, übernimmt Mitschrift sie automatisch als Notizen, auch aus allen Unterordnern. Das läuft im Hintergrund: Du kannst sofort weiterarbeiten, unten links zeigt ein Hinweis den Fortschritt, und die Notizen erscheinen nach und nach.'),
      ul(
        'Ordner werden zu Unterseiten oder Tags, [[Verweise]] zu Links, Frontmatter zu Tags und Eigenschaften.',
        'Deine Originaldateien bleiben unverändert. Änderungen, die du in Mitschrift machst, landen nur in Mitschrift.',
        'Jede Datei wird nur einmal übernommen. Neue .md-Dateien, die später in den Ordner kommen, holt Mitschrift beim nächsten Öffnen des Vaults nach.',
        'Bei sehr großen Vaults zeigt die Seitenleiste zunächst nur die ersten 300 Notizen; „weitere anzeigen“ oder die Suche liefern den Rest.',
      ),
      p('Mit ', b('Browser-Speicher'), ' im selben Menü trennst du den Ordner wieder. Die Dateien bleiben dort liegen, und Mitschrift fragt, ob die Notizen zurück in den Browser übernommen werden sollen.'),
      note('Der Browser merkt sich den Ordner. Nach einem Neustart kann es aber sein, dass er dich einmal fragt, ob Mitschrift weiter darauf zugreifen darf – dann einfach ', b('Zugriff erlauben'), '.'),
      tip('Ein Ordner in iCloud Drive, OneDrive oder Dropbox ist eine einfache Möglichkeit, Notizen automatisch zu sichern und auf mehreren Computern zu nutzen.'),

      tryIt('go:/einstellungen/vault', 'Deinen Speicherort ansehen', 'In den Einstellungen unter Vault.'),

      h2('Dateien verwalten'),
      p('Unter ', b('Einstellungen → Dateien'), ' (oder ', b('Ablage → Dateien verwalten …'), ') siehst du alles, was du in Notizen hochgeladen hast: Bilder, PDFs, Anhänge.'),
      ul(
        [b('Speicher'), ' – wie viel Platz die Dateien und der Text der Notizen belegen, bei Browser-Speicher auch, wie viel vom Kontingent des Browsers verbraucht ist. Der bunte Balken zeigt die Aufteilung nach Typ; ein Klick auf einen Typ filtert die Liste.'],
        [b('Verwendung'), ' – zu jeder Datei steht, in welchen Notizen sie vorkommt (mit Link). Dateien aus dem Papierkorb zählen als verwendet.'],
        [b('Aufräumen'), ' – Dateien, die in keiner Notiz mehr vorkommen, löschst du mit einem Klick gesammelt oder einzeln. Eine Datei, die noch benutzt wird, löschst du nur nach Rückfrage.'],
        [b('Vorschau, Öffnen, Herunterladen'), ' – wie im Anhang-Block. In der App kannst du Dateien außerdem in der Standard-App des Systems öffnen, auf dem Mac PDFs und Bilder in Vorschau.'],
      ),

      h2('Dauerhafter Speicher'),
      p('Browser dürfen die Daten einer Website bei Speichermangel oder nach längerer Inaktivität löschen. Mitschrift bittet den Browser deshalb, deine Notizen ', b('dauerhaft'), ' aufzubewahren. Ob das geklappt hat, siehst du unter ', b('Mitschrift → Über Mitschrift'), ':'),
      ul(
        [b('„Speicher: dauerhaft“'), ' – alles in Ordnung, der Browser löscht die Notizen nicht von selbst.'],
        [b('„Speicher: nicht geschützt“'), ' – der Browser darf die Notizen in Ausnahmefällen löschen. Mach hier besonders regelmäßig Backups – oder installiere Mitschrift als App, dann wird der Speicher meist dauerhaft.'],
        [b('„Speicher: Ordner …“'), ' – die Notizen liegen als Dateien in deinem Ordner.'],
      ),
      p('Dort stehen außerdem der belegte Speicherplatz und das Datum deines letzten Backups.'),

      h2('So bist du auf der sicheren Seite'),
      ol(
        ['Mach regelmäßig ein ', b('Backup'), ' (', noteLink('export', 'Export, Import & Backup'), ') und speichere es außerhalb des Browsers.'],
        ['Nutze – wenn möglich – einen ', b('Ordner'), ' als Speicherort, idealerweise in einem Cloud-Ordner.'],
        ['Installiere Mitschrift als ', b('App'), ' (Seitenleiste unten → App installieren).'],
        ['Lösche nicht den Browser-Verlauf „mit Website-Daten“, solange deine Notizen nur im Browser liegen.'],
      ),
      warning('Privates Surfen bzw. Inkognito-Fenster eignen sich nicht für Mitschrift: Beim Schließen des Fensters löscht der Browser alles, was du dort geschrieben hast.'),

      h2('Auf mehreren Geräten (Sync)'),
      p('Dafür gibt es zwei Wege: den eigenen ', noteLink('sync', 'Sync von Mitschrift'), ' (experimentell, verschlüsselt, mit Konto und Abo) – oder den ', b('Ordner-Speicher'), ', den du mit jedem Dienst abgleichst, der Ordner synchronisiert: iCloud Drive, Dropbox, OneDrive, Syncthing oder Nextcloud. Der zweite Weg geht so:'),
      ol(
        ['Lege einen Ordner innerhalb des synchronisierten Bereichs an, zum Beispiel ', b('iCloud Drive/Mitschrift'), '.'],
        ['Wähle ihn auf dem ersten Gerät unter ', b('Einstellungen → Speicher'), ' und übernimm deine Notizen.'],
        'Wähle auf jedem weiteren Gerät denselben Ordner. Änderungen von außen erkennt Mitschrift von selbst und lädt die Notiz neu.',
      ),
      p(b('Wenn zwei Geräte dieselbe Notiz gleichzeitig ändern'), ', legt der Sync-Dienst eine zweite Datei an („… conflicted copy“). Mitschrift erkennt das, behält deine Fassung und zeigt unten rechts ', b('„Sync-Konflikt lösen“'), '. Dort siehst du die Unterschiede und wählst:'),
      ul(
        [b('Meine behalten'), ' – die andere Fassung wird verworfen.'],
        [b('Andere Fassung übernehmen'), ' – sie ersetzt deine.'],
        [b('Beide behalten'), ' – die andere Fassung wird eine eigene Notiz mit „(Konflikt)“ im Titel.'],
      ),
      tip('Was du nicht behältst, landet im ', noteLink('export', 'Versionsverlauf'), ' der Notiz – du kannst es dort wiederholen.'),
      warning('Öffne die Notiz nicht gleichzeitig auf zwei Geräten und tippe parallel: Beim Ordner-Weg ist der Abgleich Sache des Cloud-Dienstes und braucht ein paar Sekunden. Gemeinsam schreiben geht über „Teilen“.'),

      h2('Offline arbeiten'),
      p('Nach dem ersten Öffnen funktioniert Mitschrift auch ohne Internet – im Zug, im Flugzeug oder bei schlechtem WLAN in der Schule. Nur Inhalte aus dem Netz, also Bilder per Link oder eingebettete Videos, brauchen eine Verbindung. Gibt es eine neue Version von Mitschrift, lädt sie im Hintergrund und wird übernommen, sobald du kurz nicht tippst – deine Änderungen sind dann schon gespeichert.'),
    ],
  }),
};

export default page;
