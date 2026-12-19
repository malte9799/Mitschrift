import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, h2, important, note, p, tip, tryIt, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'teilen',
  title: 'Teilen & Zusammenarbeiten',
  parent: 'main',
  order: 115,
  section: 'data',
  doc: () => ({
    type: 'doc',
    content: [
      p('Du kannst eine einzelne Notiz oder eine Notiz samt allen Unterseiten mit anderen teilen – zum Lesen oder zum gemeinsamen Schreiben. Das klappt in jedem Vault, auch ohne Sync.'),
      note('Zum Einladen brauchst du ein Abo; wer eingeladen wird, braucht nur ein kostenloses Mitschrift-Konto.'),

      h2('So teilst du'),
      ul(
        [b('Teilen'), ' oben in der Notiz öffnen und ', b('Teilen starten'), '. Hat die Notiz Unterseiten, wählst du vorher ', b('Nur diese Notiz'), ' oder ', b('Mit allen Unterseiten'), '.'],
        ['E-Mail-Adresse eingeben und ', b('Einladen'), '. Wer noch kein Konto hat, bekommt eine Mail mit dem Hinweis, eins anzulegen – ohne Inhalt und ohne Schlüssel.'],
        ['Pro Person legst du fest: ', b('Kann lesen'), ' oder ', b('Kann bearbeiten'), '.'],
        ['Mit dem Link-Zugriff kann jeder mit dem Link lesen oder bearbeiten – ganz ohne Konto. Standard ist ', b('Nur eingeladene Personen'), '.'],
        [b('Mit allen Unterseiten'), ' teilst du auch die, die du später anlegst. Ordner aus der Seitenleiste lassen sich nicht als Ganzes teilen.'],
      ),
      p('Was dir andere geteilt haben, findest du in der Seitenleiste unter ', b('Mit mir geteilt'), '.'),

      h2('Wie funktioniert die Verschlüsselung?'),
      p('Geteilte Notizen sind Ende-zu-Ende-verschlüsselt: Der Server sieht nur unlesbare Daten. Für jede Freigabe gibt es einen eigenen Schlüssel.'),
      ul(
        'Bei eingeladenen Personen wird der Schlüssel für ihr Konto „eingepackt“. Nur sie können ihn auspacken.',
        ['Bei Links steckt der Schlüssel hinter dem „#“ im Link. Dieser Teil wird nie an den Server geschickt – behandle den Link also wie einen Schlüssel.'],
      ),
      p('Damit die Notiz bei den anderen ankommt, muss Mitschrift bei dir mit dem Vault geöffnet sein. Bist du offline, sehen andere den letzten Stand und bekommen neue Änderungen, sobald du wieder da bist.'),

      tryIt('go:/geteilt', '„Mit mir geteilt“ öffnen'),

      h2('Jemanden entfernen'),
      important('Wenn du jemanden entfernst, erneuert Mitschrift den Schlüssel. Damit ist auch der alte Link tot – du bekommst einen neuen. Schon Gelesenes kann niemand vergessen machen.'),
      tip('Randnotizen und Kommentare werden mitgeteilt – wer bearbeiten darf, kann sie auch ändern. Bilder und Dateien werden beim Teilen noch nicht übertragen.'),
    ],
  }),
};

export default page;
