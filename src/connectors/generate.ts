/** Lernstoff erzeugen: eine Anfrage für alle gewählten Arten, die Antwort wird zu echten Lern-Blöcken. */
import type { PMNode } from '@/export/model';

export const KINDS = {
  cards: { label: 'Karteikarten', shape: '"cards": [{"front":"…","back":"…"}]' },
  quiz: { label: 'Quiz', shape: '"quiz": [{"question":"…","options":["…","…","…","…"],"correct":0,"why":"…"}]' },
  cloze: { label: 'Lückentext', shape: '"cloze": ["Ganzer Satz, in dem jeder gesuchte Begriff in {{doppelten Klammern}} steht."]' },
  matching: { label: 'Zuordnen', shape: '"matching": [{"left":"Begriff","right":"Erklärung"}]' },
  ordering: { label: 'Reihenfolge', shape: '"ordering": {"question":"…","items":["erster Schritt","zweiter Schritt","…"]}' },
  freetext: { label: 'Offene Fragen', shape: '"freetext": [{"question":"…","sample":"Musterlösung","keywords":"Wort, Wort"}]' },
} as const;

export type Kind = keyof typeof KINDS;

export function generatePrompt(kinds: Kind[], count: number, topic: string) {
  return [
    topic ? `Erstelle Lernmaterial zum Thema „${topic}“.` : 'Erstelle Lernmaterial zum Inhalt des Materials.',
    `Je Art etwa ${count} Einträge (bei „ordering“ eine Aufgabe mit 3 bis 8 Schritten).`,
    'Antworte ausschließlich mit einem JSON-Objekt dieser Form:',
    `{${kinds.map((k) => KINDS[k].shape).join(', ')}}`,
  ].join('\n');
}

type Raw = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Raw[]) : []);
const strings = (v: unknown) => (Array.isArray(v) ? v.map(s).filter(Boolean) : []);
const heading = (text: string): PMNode => ({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text }] });

/** `{{…}}` wird zur Lücken-Markierung. */
export function clozeParagraph(sentence: string): PMNode | null {
  const content = sentence
    .split(/(\{\{[^{}]+\}\})/)
    .filter(Boolean)
    .map((part): PMNode => (part.startsWith('{{') ? { type: 'text', text: part.slice(2, -2), marks: [{ type: 'cloze' }] } : { type: 'text', text: part }));
  return content.some((n) => n.marks) ? { type: 'paragraph', content } : null;
}

/** Modelle nennen die richtige Antwort gern immer an derselben Stelle – neu mischen. */
function shuffled(options: string[], correct: number) {
  const order = options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { options: order.map((i) => options[i]), correct: order.indexOf(correct) };
}

/** Antwort des Modells prüfen → Vorschautext und Blöcke. Unbrauchbare Einträge fallen weg. */
export function parseGenerated(answer: string, kinds: Kind[]): { preview: string; nodes: PMNode[] } {
  let data: Raw;
  try {
    data = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)) as Raw;
  } catch {
    throw new Error('Die Antwort ließ sich nicht lesen. Versuch es noch einmal oder wähle ein anderes Modell.');
  }
  const preview: string[] = [];
  const nodes: PMNode[] = [];
  const add = (kind: Kind, lines: string[], ...blocks: PMNode[]) => {
    preview.push(`${KINDS[kind].label}\n${lines.join('\n')}`);
    nodes.push(...blocks);
  };

  for (const kind of kinds) {
    if (kind === 'cards') {
      const cards = list(data.cards).map((c) => ({ front: s(c.front), back: s(c.back) })).filter((c) => c.front && c.back);
      if (cards.length) add(kind, cards.map((c) => `• ${c.front}\n   → ${c.back}`), { type: 'flashcards', attrs: { title: '', cards } });
    } else if (kind === 'quiz') {
      const questions = list(data.quiz)
        .map((q) => ({ question: s(q.question), options: strings(q.options), correct: Number(q.correct), why: s(q.why) }))
        .filter((q) => q.question && q.options.length > 1 && Number.isInteger(q.correct) && q.correct >= 0 && q.correct < q.options.length)
        .map((q) => ({ ...q, ...shuffled(q.options, q.correct) }));
      if (questions.length) add(kind, questions.map((q) => `${q.question}\n${q.options.map((o, i) => `  ${i === q.correct ? '✓' : '·'} ${o}`).join('\n')}`), { type: 'quiz', attrs: { questions } });
    } else if (kind === 'cloze') {
      const sentences = strings(data.cloze);
      const paragraphs = sentences.map(clozeParagraph).filter((p): p is PMNode => !!p);
      if (paragraphs.length) add(kind, sentences.map((x) => x.replace(/\{\{([^{}]+)\}\}/g, '[$1]')), heading('Lückentext'), ...paragraphs);
    } else if (kind === 'matching') {
      const pairs = list(data.matching).map((p) => ({ left: s(p.left), right: s(p.right) })).filter((p) => p.left && p.right);
      if (pairs.length > 1) add(kind, pairs.map((p) => `${p.left} – ${p.right}`), { type: 'matching', attrs: { pairs } });
    } else if (kind === 'ordering') {
      const o = (data.ordering ?? {}) as Raw;
      const items = strings(o.items);
      if (items.length > 1) add(kind, [s(o.question), ...items.map((x, i) => `${i + 1}. ${x}`)], { type: 'ordering', attrs: { question: s(o.question), items } });
    } else {
      const questions = list(data.freetext).map((q) => ({ question: s(q.question), sample: s(q.sample), keywords: s(q.keywords) })).filter((q) => q.question && q.sample);
      if (questions.length) add(kind, questions.map((q) => `• ${q.question}`), { type: 'freetext', attrs: { questions } });
    }
  }
  if (!nodes.length) throw new Error('Es ist nichts Brauchbares entstanden. Versuch es noch einmal.');
  return { preview: preview.join('\n\n'), nodes };
}
