import type { HandbuchPage } from '@/app/handbuch/registry';
import { b, h2, important, note, noteLink, ol, p, tip, tryIt, ul } from '@/app/handbuch/blocks';

const page: HandbuchPage = {
  key: 'sync',
  title: 'Sync zwischen Geräten',
  parent: 'main',
  order: 118,
  section: 'data',
  blurb: 'Dieselben Notizen auf allen deinen Geräten.',
  doc: () => ({
    type: 'doc',
    content: [
      p('Mit Sync hast du einen Vault auf Laptop, Handy und Tablet – Ende-zu-Ende-verschlüsselt: Der Server sieht weder Inhalte noch Namen.'),
      note('Zum Synchronisieren brauchst du ein Konto und ein Abo. Behalte trotzdem ein ', noteLink('export', 'Backup'), '.'),

      h2('Auf dem ersten Gerät'),
      ol(
        ['Unter ', b('Einstellungen → Konto'), ' anmelden – mit E-Mail-Code, Google, Apple, GitHub oder Microsoft.'],
        ['Verschlüsselung einrichten und den ', b('Wiederherstellungsschlüssel'), ' sicher aufbewahren.'],
        ['Unter ', b('Einstellungen → Sync'), ' bei „Sync für diesen Vault“ auf ', b('Sync einschalten'), ' tippen – Sync gilt je Vault, du entscheidest für jeden einzeln.'],
      ),
      important('Den Wiederherstellungsschlüssel siehst du nur einmal. Verlierst du ihn und alle deine Geräte, kommt niemand mehr an die verschlüsselten Notizen – auch wir nicht.'),

      h2('Ein weiteres Gerät hinzufügen'),
      ol(
        'Auf dem neuen Gerät mit demselben Konto anmelden.',
        ['Entsperren: per QR-Code von einem Gerät, das schon läuft (dort ', b('Einstellungen → Konto → Neues Gerät freigeben'), '), mit einem Passkey oder mit dem Wiederherstellungsschlüssel.'],
        ['Unter ', b('Einstellungen → Alle Vaults → In der Cloud'), ' den Vault ', b('Im App-Speicher öffnen'), ' oder ', b('In Ordner laden'), '.'],
      ),
      tryIt('go:/einstellungen/sync', 'Sync-Einstellungen öffnen'),

      h2('Was abgeglichen wird'),
      p('Titel, Text und Unterseiten deiner Notizen samt Randnotizen und Kommentaren, dazu deine Ordner mit Name, Symbol, Farbe und Beschreibung und deine Tags mit Name und Farbe. Sync gilt je Vault und nur für den, der gerade geöffnet ist. Änderungen, die du offline machst, gehen raus, sobald du wieder verbunden bist.'),
      p('Haben zwei Geräte ein Tag mit demselben Namen, wird daraus eins. Damit Tags ankommen, muss auf allen Geräten die neue Version laufen.'),
      p('Noch ', b('nicht'), ' abgeglichen werden:'),
      ul('Bilder und Datei-Anhänge', 'Glossar, Termine und gespeicherte Ausschnitte', 'Lernstände deiner Karteikarten'),
      p('Randnotizen und Kommentare ändern sich mit: Bearbeiten zwei Geräte dieselbe Randnotiz gleichzeitig, gilt die zuletzt gespeicherte Änderung. Bei Ordner-Vaults liegen die Randnotizen in der Datei ', b('.mitschrift.json'), '; wenn du sie dort von Hand änderst, werden diese Änderungen nicht in den Sync übernommen.'),
      tip('Läuft dein Abo aus, pausiert der Sync: Lesen geht weiter, deine Änderungen bleiben auf dem Gerät, bis du wieder ein Abo hast.'),

      h2('Sync ausschalten'),
      p('Über ', b('Sync ausschalten …'), '. Die Notizen auf dem Gerät bleiben in jedem Fall. Du wählst, ob die Cloud-Kopie bestehen bleibt (deine anderen Geräte gleichen weiter ab) oder gelöscht wird.'),
      p('Notizen mit anderen Personen teilst du getrennt davon: ', noteLink('teilen', 'Teilen & Zusammenarbeiten'), '.'),
    ],
  }),
};

export default page;
