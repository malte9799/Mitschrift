/** Startseite des Handbuchs: kurz und einladend, darunter je Abschnitt die Themenkarten. */
import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, cards, columns, h2, h3, hr, kbd, mark, p, quote, tip } from '@/app/handbuch/blocks';
import { SECTIONS, type SectionId } from '@/app/handbuch/sections';

const page: HandbuchPage = {
  key: 'main',
  title: 'Handbuch 📖',
  parent: null,
  order: 0,
  doc: () => ({
    type: 'doc',
    content: [
      p('Schön, dass du hier bist! Mitschrift ist ein ruhiger Ort für ', mark('Notizen'), ', ', mark('Aufgaben', 'Grün'), ' und ', mark('Lernen', 'Lila'), ' – alles an einem Platz.'),
      columns(
        [h3('✍️  Einfach schreiben'), p('Klick irgendwo hin und leg los. ', b('/'), ' holt Blöcke, ', kbd('⌘K'), ' findet alles.')],
        [h3('🛟  Nichts geht kaputt'), p('Alles speichert sich selbst, ', kbd('⌘Z'), ' nimmt jede Änderung zurück, Gelöschtes bleibt 30 Tage.')],
        [h3('🎓  Daraus lernen'), p('Im Lernmodus wird aus deiner Mitschrift eine Übung.')],
      ),
      hr('dots'),
      ...(Object.keys(SECTIONS) as SectionId[]).flatMap((id) => [h2(SECTIONS[id].title), cards(id)]),
      hr('dots'),
      quote('Du musst nichts auswendig können. Lies das Kapitel, das du gerade brauchst – oder blättere unten auf jeder Seite mit „Weiter“ durch alles.'),
      tip('Die Beispiele sind echt: Karten lassen sich umdrehen, Diagramme bewegen, Text bearbeiten. Gespeichert wird nichts – beim Verlassen der Seite ist alles wieder wie vorher.'),
    ],
  }),
};

export default page;
