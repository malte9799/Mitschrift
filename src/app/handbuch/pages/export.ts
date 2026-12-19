import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, h2, h3, important, kbd, note, noteLink, ol, p, table, tip, tryIt, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'export',
  title: 'Export, Import & Backup',
  parent: 'main',
  order: 110,
  section: 'data',
  art: 'export',
  blurb: 'PDF und Markdown, Import und Backup.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Deine Notizen gehören dir. Du kannst jede einzelne Notiz in gängige Formate exportieren oder ausdrucken – und mit einem Backup alle Notizen auf einmal sichern.'),

      h2('Eine Notiz exportieren'),
      p('Öffne die Notiz und wähle ', b('Ablage → Exportieren'), '. Es gibt fünf Formate:'),
      table(
        ['Format', 'Geeignet für'],
        [b('PDF'), 'Abgeben, Teilen, Ausdrucken. Öffnet den Druckdialog – dort „Als PDF sichern“ wählen. Der Text bleibt scharf und durchsuchbar.'],
        [b('Markdown'), 'Andere Notiz-Apps (Obsidian, Notion …), GitHub, Texteditoren. Formeln, Fußnoten, Checklisten und Hinweis-Kästen bleiben erhalten.'],
        [b('HTML'), 'Eine eigenständige Webseite mit allen Bildern – öffnet sich in jedem Browser.'],
        [b('Reiner Text'), 'Nur der Text, ohne jede Formatierung.'],
        [b('Rich Text (RTF)'), 'Word, Pages, LibreOffice – mit Formatierung und Bildern.'],
      ),
      p('Interaktive Blöcke werden dabei in eine lesbare Form gebracht: Karteikarten und Quiz als Tabelle mit Fragen und Antworten, Diagramme und Zeitstrahl als beschriftete Liste, der Funktionsplotter als Grafik, Sammlungen als Tabelle.'),

      p('Bei einer ', noteLink('handschrift', 'Handschrift'), ' gibt es statt der Textformate PDF, HTML und die aktuelle Seite als Bild (PNG oder SVG). Eine ', noteLink('praesentationen', 'Präsentation'), ' wird mit den Texten und Notizen ihrer Folien exportiert, noch nicht als Folienbilder.'),

      h2('Drucken'),
      p(b('Ablage → Drucken …'), ' oder ', kbd('⌘P'), ' öffnet den Druckdialog für die aktuelle Notiz. Das Ergebnis ist für Papier gestaltet: ohne Seitenleiste und Menüs, in gut lesbarer Schrift.'),
      h3('Seiten selbst festlegen'),
      p('Wo eine neue Seite beginnt, bestimmst du mit dem Block ', b('Seitenumbruch'), ' (über ', b('/seitenumbruch'), '). Sobald eine Notiz einen Seitenumbruch enthält, zeigt Mitschrift jede Seite als eigene Karte – du siehst also schon beim Schreiben, wie der Ausdruck aufgeteilt wird.'),
      p('So sieht ein Seitenumbruch in der Notiz aus:'),
      { type: 'horizontalRule', attrs: { variant: 'page' } },
      tryIt('print', 'Diese Seite drucken', 'Zeigt den Druckdialog – auch als PDF sichern geht dort.'),
      tip('Für ein Handout: Notiz in Abschnitte gliedern, vor jedem Abschnitt einen Seitenumbruch setzen und dann als PDF sichern.'),

      h2('Backup'),
      p('Ein Backup ist eine einzige Datei mit ', b('allem'), ': allen Notizen, Tags, Glossar-Begriffen, Kalenderterminen sowie allen Bildern und Datei-Anhängen.'),
      h3('Backup sichern'),
      ol(
        ['Wähle ', b('Ablage → Backup aller Notizen sichern …'), '.'],
        ['Mitschrift lädt eine ', b('.json'), '-Datei herunter. Bewahre sie an einem sicheren Ort auf – in deiner Cloud, auf einem USB-Stick oder einer externen Festplatte.'],
      ),
      p('Wann du zuletzt ein Backup gemacht hast, steht unter ', b('Mitschrift → Über Mitschrift'), '.'),
      h3('Backup einspielen'),
      ol(
        ['Wähle ', b('Ablage → Backup einspielen …'), ' und wähle die Backup-Datei aus.'],
        'Mitschrift zeigt dir, von wann das Backup ist und wie viele Notizen es enthält. Bestätige mit Einspielen.',
      ),
      p('Beim Einspielen geht nichts verloren: Vorhandene Notizen bleiben erhalten, neue kommen dazu, und wenn eine Notiz in beiden Fassungen existiert, gewinnt die neuere. Am Ende meldet Mitschrift, wie viele Notizen neu, aktualisiert oder unverändert sind.'),
      tip('Mit einem Backup ziehst du auch auf einen neuen Computer oder in einen anderen Browser um: Backup sichern, auf dem neuen Gerät Mitschrift öffnen, Backup einspielen.'),
      important('Mitschrift speichert alles lokal auf deinem Gerät, nicht in einer Cloud. Mach deshalb regelmäßig ein Backup – zum Beispiel einmal pro Woche oder vor jeder Klausurphase. Warum das wichtig ist, erklärt ', noteLink('speicher', 'Speicherort & Datensicherheit'), '.'),

      h2('Importieren'),
      p('Kommst du von Obsidian, Notion oder einer anderen Markdown-App, holst du deine Notizen mit ', b('Ablage → Importieren'), ' herüber:'),
      ul(
        [b('Markdown-Dateien …'), ' – eine oder mehrere ', b('.md'), '-Dateien (und Bilder dazu) auswählen.'],
        [b('Ordner (Obsidian, Notion) …'), ' – einen ganzen Ordner wählen, zum Beispiel deinen Obsidian-Vault. Bei Notion exportierst du als „Markdown & CSV“, entpackst die ZIP-Datei und wählst den Ordner.'],
        [b('Präsentation …'), ' – PowerPoint (.pptx), OpenDocument (.odp) oder Keynote (eingeschränkt). Mehr dazu unter ', noteLink('praesentationen', 'Präsentationen'), '.'],
        [b('Handschrift …'), ' – PDF, Xournal++ oder InkML. Mehr dazu unter ', noteLink('handschrift', 'Handschrift'), '.'],
      ),
      table(
        ['Im Original', 'In Mitschrift'],
        [['Frontmatter (Titel, ', b('tags'), ', Datum)'], 'Titel, Tags und Erstelldatum der Notiz'],
        ['Weitere Frontmatter-Schlüssel (status, punkte …)', 'Eigenschaften mit passendem Typ (Zahl, Datum, Checkbox, Mehrfachauswahl …)'],
        [[b('#tag'), ' im Text'], 'Tag der Notiz'],
        ['[[Verweis]], [[Notiz|Anzeigetext]]', 'Link auf die importierte Notiz (ohne Ziel bleibt nur der Text)'],
        ['![[bild.png]] und ![](bild.png)', 'Bild in der Notiz'],
        ['> [!tip] Titel (Hinweis-Kasten)', 'Hinweis-Kasten; die Typen werden den fünf Varianten zugeordnet'],
        ['Ordner mit gleichnamiger Notiz (Notion)', 'Unterseiten'],
        ['Andere Ordner', 'Ordner mit demselben Namen'],
        ['Checklisten, Tabellen, Code, Formeln, Fußnoten', 'Bleiben als eigene Blöcke erhalten'],
      ),
      tip('Importiere in einem Rutsch, damit sich die Verweise zwischen den Notizen finden. Ein zweiter Import derselben Dateien legt Kopien an – nichts wird überschrieben.'),

      h2('Versionsverlauf'),
      p('Mitschrift merkt sich frühere Stände jeder Notiz. Gesichert wird der Stand ', b('vor'), ' dem Weiterschreiben – nach einer Pause von zehn Minuten und bei langen Sitzungen alle 30 Minuten. Pro Notiz bleiben die letzten 80 Stände erhalten.'),
      ol(
        ['Öffne die Notiz und wähle ', b('Ablage → Versionsverlauf …'), ' (oder in der rechten Leiste ', b('Info → Versionsverlauf'), ').'],
        'Links wählst du einen Stand. ',
        ['Unter ', b('Änderungen'), ' siehst du, was seitdem hinzukam (grün) und was wegfiel (rot). ', b('Vorschau'), ' zeigt den alten Stand als Seite.'],
        ['Mit ', b('Wiederherstellen'), ' wird er zur aktuellen Fassung. Die bisherige Fassung landet vorher selbst im Verlauf – du kannst also immer zurück.'],
      ),
      note('Der Verlauf liegt im selben Speicher wie die Notizen: im Browser-Speicher oder – bei Ordner-Speicher – in ', b('.mitschrift/verlauf/'), '. Er steckt nicht im Backup und verschwindet, wenn eine Notiz endgültig gelöscht wird.'),

      h2('Vorlagen weitergeben'),
      ul(
        ['Eine einzelne Notiz gibst du am einfachsten als ', b('Markdown'), ' weiter. Die Empfängerin kopiert den Inhalt und fügt ihn in eine eigene Notiz ein – Mitschrift baut daraus wieder Blöcke (', noteLink('schreiben', 'Schreiben & Formatieren'), ').'],
        ['Für die Klasse oder Lerngruppe zum Lesen eignet sich ', b('PDF'), ' oder ', b('HTML'), '.'],
      ),
    ],
  }),
};

export default page;
