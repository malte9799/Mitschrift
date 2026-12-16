import type { NotePatch } from '@/storage';
import { HIGHLIGHTS } from '@/editor/highlight';

type Inline = string | object;
const t = (text: string, marks?: (string | object)[]) => ({
  type: 'text',
  text,
  ...(marks ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {}),
});
const inline = (content: Inline[]) => content.map((c) => (typeof c === 'string' ? t(c) : c));
const b = (text: string) => t(text, ['bold']);
const mark = (text: string) => t(text, ['bold', { type: 'highlight', attrs: { color: HIGHLIGHTS[0].value } }]);
const p = (...content: Inline[]) => ({ type: 'paragraph', content: inline(content) });
const h2 = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [t(text)] });
const hr = () => ({ type: 'horizontalRule', attrs: { variant: 'dots' } });
const callout = (variant: string, ...content: object[]) => ({ type: 'callout', attrs: { variant }, content });
const ul = (...items: Inline[][]) => ({ type: 'bulletList', content: items.map((it) => ({ type: 'listItem', content: [p(...it)] })) });
const tasks = (...items: Inline[][]) => ({ type: 'taskList', content: items.map((it) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(...it)] })) });

/** Willkommens-Notiz für den ersten Start – zum Herumspielen, mit Verweis aufs Handbuch für alles Weitere. */
export function welcomeNote(): NotePatch {
  const doc = {
    type: 'doc',
    content: [
      callout('note', p('Denk dir Mitschrift als dein persönliches Notizbuch: ', b('Mitschriften'), ', ', b('Aufgaben'), ' und ', b('Kalender'), ' an einem Ort – und aus allem kannst du direkt lernen.')),

      h2('So macht Schreiben Spaß'),
      ul(
        ['Dies ist dein Editor. ', b('Klick irgendwo und schreib los'), ' – du kannst nichts kaputt machen.'],
        [b('Markiere'), ' etwas Text für ', mark('Textmarker'), ', fett, kursiv und Farben.'],
      ),

      h2('Mehr als nur Wörter'),
      p('Tippe ', t('/', ['code']), ' in einer leeren Zeile und sieh, was alles geht: Tabellen, Bilder, Formeln, Karteikarten, Diagramme, Whiteboards. Ein Bild kannst du auch einfach hineinziehen.'),

      h2('Erledige deine Sachen'),
      tasks(
        ['Hake diese Aufgabe ab.'],
        ['Lege eine eigene an: ', t('[ ]', ['code']), ' und Leertaste. Mit ', b('Fällig …'), ' landet sie im Kalender.'],
      ),

      h2('Üben statt nur lesen'),
      p('Oben zwischen ', b('Bearbeiten'), ' und ', b('Lernen'), ' umschalten: Dann wird aus der Lücke ein Eingabefeld. Die Mitochondrien sind das ', t('Kraftwerk', ['cloze']), ' der Zelle.'),
      {
        type: 'toggleBlock',
        attrs: { summary: 'Kurz ausprobieren: Was ist die Hauptstadt von Australien?', open: false },
        content: [p('Canberra – nicht Sydney. So fragst du dich selbst ab.')],
      },

      h2('Mach es zu deinem'),
      p('Unter ', b('Mitschrift → Einstellungen'), ' wählst du Farbschema, Schrift und Größe.'),
      hr(),

      callout(
        'tip',
        p('👋 ', b('Spiel ruhig mit dieser Notiz herum'), ' – ändere sie oder lösch sie, sie ist nur dafür da.'),
        p('Alles Weitere steht im ', t('Handbuch', [{ type: 'link', attrs: { href: '/handbuch' } }]), ' (in der Seitenleiste unter ', b('Mehr → Handbuch'), ').'),
      ),
    ],
  };
  return { title: 'Hier geht’s los 👋', content: JSON.stringify(doc) };
}
