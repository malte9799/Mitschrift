import type { DebugDoc } from '../debugDocs';

const t = (text: string, marks?: string[]) => ({ type: 'text', text, ...(marks ? { marks: marks.map((type) => ({ type })) } : {}) });
const p = (...content: object[]) => ({ type: 'paragraph', content });
const h = (text: string) => ({ type: 'heading', attrs: { level: 2 }, content: [t(text)] });
const li = (text: string) => ({ type: 'listItem', content: [p(t(text))] });

/** Assistent unten rechts: Notiz mit Fehlern zum Verbessern, offenen Fragen und Stoff für Lernkarten. */
const doc: DebugDoc = {
  key: 'assistent',
  title: 'Debug: Assistent',
  doc: {
    type: 'doc',
    content: [
      p(t('Zum Testen: Unten rechts „Assistent“ öffnen (⌥⌘A). „Rechtschreibung und Grammatik verbessern“ markiert die Änderungen als Korrektur-Block – '), t('fett', ['bold']), t(' und andere Formatierung müssen dabei erhalten bleiben. Die KI antwortet nur in der Desktop-App.')),
      h('Das OSI-Modell'),
      p(t('Das OSI-Modell beschreibt die Komunikation in Netzwerken in '), t('sieben Schichten', ['bold']), t('. Jede Schicht hat eine eigne Aufgabe und bietet der darüberliegenden Schicht ihre Dienste an.')),
      p(t('Die unteren Schichten kümmern sich um die Übertragung, die oberen um die Anwendung. Das Modell wird oft benutzt um Fehler einzugrenzen.')),
      { type: 'bulletList', content: [li('Schicht 1: Bitübertragung (Kabel, Funk)'), li('Schicht 2: Sicherung (MAC-Adressen, Switch)'), li('Schicht 3: Vermittlung (IP-Adressen, Router)'), li('Schicht 4: Transport (TCP und UDP)')] },
      { type: 'codeBlock', attrs: { language: 'bash' }, content: [t('ping 192.168.0.1  # Code bleibt unverändert, auch mit Fehlern wie teh')] },
      h('Fragen'),
      p(t('Was ist der Unterschied zwischen TCP und UDP?')),
      p(t('Auf welcher Schicht arbeitet ein Router?')),
      p(),
    ],
  },
};

export default doc;
