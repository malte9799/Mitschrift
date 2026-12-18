import type { DebugDoc } from '../debugDocs';

const t = (text: string) => ({ type: 'text', text });
const p = (text: string) => ({ type: 'paragraph', content: [t(text)] });

const base = [
  p('Die Mitochondrien sind das Kraftwerk der Zelle.'),
  p('Sie erzeugen ATP durch die Zellatmung.'),
  p('Die DNA liegt im Zellkern.'),
  p('Bei der Mitose wird sie verdoppelt.'),
  p('Danach teilt sich die Zelle.'),
  p('Das ist alles.'),
  p('Ende.'),
];

/** Korrektur-Block: festgehaltene Fassung (base) vs. aktueller Inhalt. */
const doc: DebugDoc = {
  key: 'korrektur-diff',
  blocks: ['lock', 'revision'],
  title: 'Debug: Korrektur / Diff',
  doc: {
    type: 'doc',
    content: [
      p('Unten ist ein Korrektur-Block (eigener Block mit Kopf) mit Ausgangsfassung. „Markiert“ hebt Änderungen im Text hervor (Neues grün, Entferntes rot durchgestrichen), „Diff“ zeigt sie wie git diff, „Bearbeiten“ ist der reine Text. Neuer Block: Text markieren → „Korrektur“ im Block-Menü.'),
      {
        type: 'revision',
        attrs: {
          lock: true,
          base: [
            { type: 'heading', attrs: { level: 2 }, content: [t('Zellbiologie')] },
            p('Die Zelle ist die kleinste lebende Einheit.'),
            { type: 'bulletList', content: [{ type: 'listItem', content: [p('Zellkern')] }, { type: 'listItem', content: [p('Mitochondrien')] }] },
          ],
        },
        content: [
          { type: 'heading', attrs: { level: 2 }, content: [t('Zellbiologie')] },
          p('Die Zelle ist die kleinste lebende Einheit aller Lebewesen.'),
          { type: 'bulletList', content: [{ type: 'listItem', content: [p('Zellkern')] }, { type: 'listItem', content: [p('Ribosomen')] }, { type: 'listItem', content: [p('Mitochondrien')] }] },
        ],
      },
      p('Darüber: gesperrte Blöcke (Schloss). Der Text sitzt exakt wie ohne Rahmen; Klick auf das Schloss entsperrt, Rechtsklick auf das Schloss bietet Diff, neuer Ausgang und Zurücksetzen. Neu: Blöcke markieren → Bearbeiten → „Auswahl sperren“ (⌥⌘L).'),
      {
        type: 'revision',
        attrs: { base },
        content: [
          p('Die Mitochondrien sind das Kraftwerk der Zelle.'),
          p('Sie erzeugen ATP durch die Zellatmung und die Gärung.'),
          p('Die DNA liegt im Zellkern der Eukaryoten.'),
          p('Bei der Mitose wird sie verdoppelt.'),
          p('Danach teilt sich die Zelle.'),
          p('Das ist alles.'),
          p('Ende.'),
          p('Neue Zeile am Schluss.'),
        ],
      },
    ],
  },
};

export default doc;
