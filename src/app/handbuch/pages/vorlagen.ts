import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, caption, code, columns, h2, h3, kbd, noteLink, p, table, tip, tryIt, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'vorlagen',
  title: 'Vorlagen & Schnellerfassung',
  parent: 'main',
  order: 54,
  section: 'order',
  art: 'templates',
  blurb: 'Tagesnotiz, Eingang und eigene Gerüste.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Weniger Gerüst bauen, mehr schreiben: Hier geht es darum, Gedanken schnell festzuhalten und Wiederkehrendes nur einmal anzulegen.'),

      h2('Vorlagen'),
      p('Vorlagen ersparen dir, für wiederkehrende Notizen jedes Mal dasselbe Gerüst zu bauen. Klicke in der Seitenleiste mit der Maus über ', b('Neues Dokument'), ' und dann auf den Pfeil, oder wähle ', b('Ablage → Neue Notiz aus Vorlage'), '. Mitgeliefert sind:'),
      table(
        ['Vorlage', 'Inhalt'],
        [b('Unterrichts-Mitschrift'), 'Thema, Kernaussagen, offene Fragen.'],
        [b('Klausur-Vorbereitung'), 'Themen-Sammlung mit Status-Board, Lernplan und Stolpersteinen.'],
        [b('Projekt / Gruppenarbeit'), 'Ziel und Beteiligte nebeneinander, dazu eine Aufgabenliste.'],
        [b('Cornell-Notizen'), 'Stichworte links, Notizen rechts, Zusammenfassung unten – eine bewährte Mitschreibmethode.'],
      ),
      p('Auch ', b('Handschrift'), ' gibt es als Vorlage: eine leere Seite zum Schreiben mit dem Stift – siehe ', noteLink('handschrift', 'Handschrift'), '.'),
      p('So sieht zum Beispiel das Gerüst der Cornell-Notizen aus:'),
      columns(
        [h3('Stichworte'), ul('Generalstände', 'Dritter Stand', 'Ballhausschwur')],
        [h3('Notizen'), p('Im Juni 1789 erklären sich die Vertreter des Dritten Standes zur Nationalversammlung und schwören, erst auseinanderzugehen, wenn Frankreich eine Verfassung hat.')],
      ),
      caption('Zusammenfassung: Mit dem Ballhausschwur stellt sich der Dritte Stand gegen die alte Ständeordnung.'),
      h3('Eigene Vorlagen'),
      p('Jede Notiz kann selbst zur Vorlage werden: Öffne sie und wähle ', b('Ablage → Als Vorlage verwenden'), '. Sie erscheint dann im Vorlagen-Menü unter den mitgelieferten. Neue Notizen aus deiner Vorlage übernehmen ihren Inhalt und ihre Tags, der Titel bleibt leer. Ein zweiter Klick auf den Menüpunkt macht die Notiz wieder zu einer normalen Notiz.'),
      tip('Bau dir zum Beispiel eine Vorlage „Laborprotokoll“ mit den Überschriften Fragestellung, Material, Durchführung, Beobachtung und Auswertung.'),

      h2('Tagesnotiz'),
      p('Die Tagesnotiz ist deine Notiz für heute – ein fester Ort für Aufgaben und Gedanken des Tages. Der Titel ist das Datum (', code('2026-12-15'), '), dazu bekommt sie den Tag „Tagesnotiz“ und die Abschnitte „Aufgaben“ und „Notizen“.'),
      ul(
        [b('Kalender'), ' in der Seitenleiste überfahren und auf die Sonne klicken – oder ', kbd('⌥⌘T'), ' öffnet sie – beim ersten Mal wird sie angelegt, danach landest du immer in derselben.'],
        ['Im ', noteLink('kalender', 'Kalender'), ' öffnet oder legt „Tagesnotiz“ unter dem gewählten Tag die Notiz zu diesem Datum an – auch für vergangene und kommende Tage.'],
        [code('tag:tagesnotiz hat:offen'), ' sammelt alle liegengebliebenen Aufgaben.'],
      ),

      h2('Schnellerfassung'),
      p('Ein Gedanke, ein Link, eine Aufgabe – festhalten, ohne die Notiz zu verlassen, in der du gerade bist. ', kbd('⌥⌘J'), ' (oder ', b('Ablage → Schnellerfassung'), ') öffnet ein kleines Fenster, du tippst und legst ab.'),
      ul(
        [b('Eingang'), ' ist eine Sammelnotiz, die beim ersten Mal angelegt wird. Alternativ legst du in die ', b('Tagesnotiz'), ' ab; die Wahl merkt sich Mitschrift.'],
        ['Jede Zeile wird ein Absatz. Eine Zeile mit ', code('[] '), ' am Anfang wird zur Aufgabe mit Kästchen, eine alleinstehende Adresse zum Link.'],
        [kbd('⌘'), kbd('↩'), ' legt ab und schließt, ', kbd('⇧⌘↩'), ' legt ab und lässt das Fenster für den nächsten Gedanken offen.'],
      ),
      tryIt('capture', 'Schnellerfassung öffnen', 'Was du dort ablegst, landet wirklich in deinem Eingang.'),
      p('Später sortierst du den Eingang aus: Abschnitte in eigene Notizen verschieben, Aufgaben abhaken.'),
    ],
  }),
};

export default page;
