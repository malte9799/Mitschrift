/**
 * Was der Assistent zu einer Frage mitbekommt: passende Handbuch-Seiten, die offene Notiz und
 * passende andere Notizen. Gesucht wird lokal über Wörter – geschickt wird nur das Passende.
 */
import { storage, type Note } from '@/storage';
import { blocksToMarkdown } from '@/export/text';
import type { PMNode } from '@/export/model';
import { handbuchPages, pageIds } from '@/app/handbuch/registry';
import { norm, searchText } from '@/search/text';
import { noteHref } from '@/app/noteLinks';
import { parseContent } from '../notes';

export type Mode = 'auto' | 'help' | 'learn' | 'write';

export const MODES: Record<Mode, { label: string; hint: string }> = {
  auto: { label: 'Auto', hint: 'Hilft bei allem rund um deine Notizen' },
  help: { label: 'Hilfezentrum', hint: 'Fragen zu Mitschrift, aus dem Handbuch' },
  learn: { label: 'Lernen', hint: 'Abfragen, erklären, Lernstoff erstellen' },
  write: { label: 'Schreiben', hint: 'Notizen erstellen und verbessern' },
};

const BASE =
  'Du bist der Assistent in Mitschrift, einer Notiz- und Lern-App. Antworte in der Sprache des Nutzers (meist Deutsch), ' +
  'freundlich, knapp und auf den Punkt, als Markdown (keine Überschrift der Ebene 1). Erfinde nichts; wenn du etwas nicht weißt, sag es. ' +
  'Du kannst nichts selbst in der App ausführen – Knöpfe unter deiner Antwort übernehmen das, wenn du die folgenden Formate nutzt:\n' +
  '- Soll eine neue Notiz entstehen oder Text in die Notiz kommen, schreib ihn in <notiz titel="Titel">…Markdown…</notiz>. ' +
  'Nutze das nur, wenn der Nutzer Text für eine Notiz will (erstellen, zusammenfassen, gliedern, ausformulieren), nicht für normale Antworten.\n' +
  '- Verlinke Handbuch-Seiten und Notizen mit den Pfaden aus dem Kontext, z. B. [Lernmodus](/handbuch/lernmodus).';

const MODE_PROMPT: Record<Mode, string> = {
  auto: 'Hilf bei allem rund um Mitschrift und die Notizen: Fragen zur App beantworten, Notizen erklären, zusammenfassen, verbessern, Lernstoff erstellen, Notizen finden.',
  help:
    'Du bist das Hilfezentrum. Beantworte Fragen zur Bedienung von Mitschrift nur anhand der Handbuch-Auszüge. Nenne konkrete Schritte, Menüs und Tastenkürzel ' +
    'und verlinke die passende Handbuch-Seite. Steht etwas nicht im Handbuch, sag das ehrlich, statt zu raten.',
  learn:
    'Du bist Lernbegleiter. Erkläre verständlich mit Beispielen, frag ab und gib Rückmeldung. Wenn du abfragst: stelle immer nur EINE Frage, warte auf die Antwort, ' +
    'bewerte sie kurz (richtig, teilweise, falsch mit Begründung) und stelle dann die nächste. Grundlage ist die offene Notiz, sonst das genannte Thema.',
  write:
    'Du bist Schreibhilfe. Hilf beim Erstellen, Gliedern, Ausformulieren und Verbessern von Notizen. Gib Text für Notizen immer in <notiz titel="…">…</notiz> aus.',
};

// ---------- Suche ----------

const STOP = new Set(
  'der die das den dem des ein eine einen einem einer und oder aber ist sind war wie was wo wer wann warum kann ich du mir mich dir dich mit von zu im in am an auf für bei aus nach über unter nicht auch noch nur so es sie er wir ihr man sich mein meine dein deine diese dieser dieses gibt geht mache machen hilf hilfe bitte finde suche zeig erstelle erklär erkläre notiz notizen meinen meiner the a an and or to of in is'.split(' '),
);

/** Suchwörter einer Frage (normalisiert, ohne Füllwörter). */
export function terms(text: string): string[] {
  return [...new Set(norm(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !STOP.has(w));
}

/** Treffer in Titel zählen dreifach; Wortanfänge reichen („lern“ findet „Lernmodus“). */
function score(words: string[], title: string, body: string): number {
  let s = 0;
  for (const w of words) {
    const stem = w.length > 5 ? w.slice(0, -2) : w;
    if (title.includes(stem)) s += 3;
    if (body.includes(stem)) s += 1;
  }
  return s;
}

// ---------- Handbuch ----------

interface HelpPage {
  key: string;
  title: string;
  blurb: string;
  markdown: string;
  normTitle: string;
  normBody: string;
}

let helpCache: HelpPage[] | null = null;

function helpPages(): HelpPage[] {
  if (!helpCache) {
    helpCache = handbuchPages.map((p) => {
      let markdown = '';
      try {
        markdown = blocksToMarkdown(((p.doc(pageIds) as PMNode).content ?? []) as PMNode[]);
      } catch {
        /* Seite ohne Text */
      }
      return { key: p.key, title: p.title, blurb: p.blurb ?? '', markdown, normTitle: norm(`${p.title} ${p.blurb ?? ''}`), normBody: norm(markdown) };
    });
  }
  return helpCache;
}

const helpPath = (key: string) => (key === 'main' ? '/handbuch' : `/handbuch/${key}`);

/** Inhaltsverzeichnis des Handbuchs (immer dabei) und die passendsten Seiten im Volltext. */
function helpContext(question: string, max: number): string {
  const pages = helpPages();
  const words = terms(question);
  const index = pages.map((p) => `- [${p.title}](${helpPath(p.key)})${p.blurb ? `: ${p.blurb}` : ''}`).join('\n');
  const best = pages
    .map((p) => ({ p, s: score(words, p.normTitle, p.normBody) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, max);
  const excerpts = best.map(({ p }) => `<handbuch pfad="${helpPath(p.key)}" titel=${JSON.stringify(p.title)}>\n${p.markdown.slice(0, 12_000)}\n</handbuch>`).join('\n\n');
  return `<handbuch-inhalt>\n${index}\n</handbuch-inhalt>${excerpts ? `\n\n${excerpts}` : ''}`;
}

// ---------- Notizen ----------

/** Andere Notizen, die zur Frage passen: Titel-Liste und Auszüge der besten Treffer. */
async function notesContext(question: string, skipId: string | null): Promise<string> {
  const words = terms(question);
  if (!words.length) return '';
  const notes = (await storage.listNotes()).filter((n) => n.id !== skipId);
  const hits = notes
    .map((n) => {
      const t = searchText(n);
      return { n, s: score(words, t.title, t.body) };
    })
    .filter((x) => x.s >= Math.min(2, words.length))
    .sort((a, b) => b.s - a.s || b.n.updatedAt - a.n.updatedAt);
  if (!hits.length) return '';
  const list = hits.slice(0, 15).map(({ n }) => `- [${n.title || 'Ohne Titel'}](${noteHref(n.id)})`).join('\n');
  const excerpts = hits
    .slice(0, 3)
    .map(({ n }) => `<notiz-auszug pfad="${noteHref(n.id)}" titel=${JSON.stringify(n.title || 'Ohne Titel')}>\n${noteBody(n).slice(0, 5000)}\n</notiz-auszug>`)
    .join('\n\n');
  return `<passende-notizen>\n${list}\n</passende-notizen>\n\n${excerpts}`;
}

const noteBody = (n: Note) => blocksToMarkdown(parseContent(n.content));

// ---------- Zusammensetzen ----------

export interface ContextInput {
  mode: Mode;
  question: string;
  /** Offene Notiz samt Text (Markdown) – aus dem Editor, nicht aus dem Speicher. */
  note: { id: string; title: string; text: string } | null;
}

export async function systemPrompt({ mode, question, note }: ContextInput): Promise<string> {
  const parts = [BASE, MODE_PROMPT[mode]];
  const today = new Date().toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  parts.push(`Heute ist ${today}.`);
  if (mode === 'help') parts.push(helpContext(question, 4));
  else if (mode === 'auto') parts.push(helpContext(question, 2));
  if (note && mode !== 'help') {
    parts.push(`Der Nutzer hat gerade diese Notiz offen (Pfad ${noteHref(note.id)}):\n<offene-notiz titel=${JSON.stringify(note.title || 'Ohne Titel')}>\n${note.text}\n</offene-notiz>`);
  } else if (mode !== 'help') parts.push('Gerade ist keine Notiz offen.');
  if (mode === 'auto' || mode === 'write') {
    const others = await notesContext(question, note?.id ?? null);
    if (others) parts.push(others);
  }
  return parts.join('\n\n');
}
