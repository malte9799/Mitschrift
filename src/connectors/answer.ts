/**
 * Fragen direkt in der Notiz beantworten: die Frage an der Schreibmarke – oder alle offenen.
 * Grundlage sind der Text der Notiz und ihre Anhänge. Die Antwort kommt unter die Frage.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMDocNode } from '@tiptap/pm/model';
import type { PMNode } from '@/export/model';
import { alertDialog } from '@/ui/Dialog';
import { PROVIDERS, ask } from './ai';
import { getConfig } from './config';
import { noteMaterial } from './material';
import { markdownNodes } from './notes';

const SYSTEM =
  'Du beantwortest Fragen in einer Mitschrift. Nutze zuerst das Material der Notiz und ihrer Anhänge. Steht die Antwort dort nicht, ' +
  'antworte aus allgemeinem Wissen und beginne dann mit „(Nicht aus dem Material)“. Antworte in der Sprache der Frage, knapp und direkt, ' +
  'als Markdown ohne Überschriften und ohne die Frage zu wiederholen.';

/** „Was ist …“ ist auch ohne Fragezeichen eine Frage. */
const QUESTION = /(\?\s*$)|^(was|wie|warum|wieso|weshalb|wann|wo|wohin|woher|wer|wen|wem|welche[rsnm]?|wofür|wozu|womit|erkläre?|erläutere?|nenne|beschreibe?|definiere?|vergleiche?|what|how|why|when|where|who|which|explain|describe)\b/i;

export const looksLikeQuestion = (text: string) => QUESTION.test(text.trim());

export interface Target {
  question: string;
  /** Hier wird die Antwort eingefügt. */
  at: number;
}

/** Position unter der Frage: in einem Listenpunkt in den Punkt hinein (die Nummerierung bleibt), sonst hinter den Absatz. */
function below(doc: PMDocNode, pos: number): number {
  const $pos = doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) if (/^(listItem|taskItem)$/.test($pos.node(d).type.name)) return $pos.end(d);
  return $pos.after($pos.depth);
}

export function questionAtCursor(editor: Editor): Target | null {
  const { selection, doc } = editor.state;
  if (!selection.empty) {
    const question = doc.textBetween(selection.from, selection.to, '\n').trim();
    return question ? { question, at: below(doc, selection.to) } : null;
  }
  const { $from } = selection;
  const question = $from.parent.isTextblock ? $from.parent.textContent.trim() : '';
  return question ? { question, at: below(doc, $from.pos) } : null;
}

/** Fragen, unter denen noch nichts steht. */
export function openQuestions(doc: PMDocNode): Target[] {
  const out: Target[] = [];
  doc.descendants((node, pos, parent, index) => {
    if (!node.isTextblock) return true;
    const question = node.textContent.trim();
    if (node.type.name !== 'paragraph' || !looksLikeQuestion(question) || !parent) return false;
    const inItem = /^(listItem|taskItem)$/.test(parent.type.name);
    const next = index + 1 < parent.childCount ? parent.child(index + 1) : null;
    // Im Listenpunkt: beantwortet, sobald etwas darunter eingerückt ist. Sonst: sobald Text folgt, der keine Frage ist.
    const answered = next && (inItem || !(next.isTextblock && (!next.textContent.trim() || looksLikeQuestion(next.textContent))));
    // Außerhalb von Listen nur echte Fragen mit Fragezeichen – „Wenn …“-Sätze sind sonst schnell dabei.
    if (!answered && (inItem || question.endsWith('?'))) out.push({ question, at: below(doc, pos + 1) });
    return false;
  });
  return out;
}

let running: AbortController | null = null;

function toast(text: string) {
  const el = document.createElement('div');
  el.className = 'ai-toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  return el;
}

async function answer(editor: Editor, targets: Target[]) {
  if (running) return;
  const controller = (running = new AbortController());
  // Während die Antwort entsteht, darf weitergeschrieben werden: die Stellen wandern mit.
  const open = targets.map((t) => ({ ...t, lost: false }));
  const follow = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => {
    for (const t of open) {
      const moved = transaction.mapping.mapResult(t.at, -1);
      t.at = moved.pos;
      t.lost ||= moved.deletedAcross;
    }
  };
  const stop = () => controller.abort();
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && stop();
  editor.on('transaction', follow);
  editor.on('destroy', stop);
  window.addEventListener('keydown', onKey);
  const note = toast('KI liest die Notiz …');
  try {
    const material = await noteMaterial(editor.getJSON() as PMNode);
    const what = material.files.length ? ` mit ${material.files.length} Anhängen` : '';
    for (const [i, t] of open.entries()) {
      note.textContent = `${PROVIDERS[getConfig().provider]} antwortet${what}${open.length > 1 ? ` (${i + 1}/${open.length})` : ''} … Esc bricht ab`;
      const text = await ask({
        system: SYSTEM,
        prompt: `<material>\n${material.text}\n</material>\n\nFrage: ${t.question}`,
        files: material.files,
        signal: controller.signal,
        onText: () => undefined,
      });
      const nodes = await markdownNodes(text);
      if (controller.signal.aborted || editor.isDestroyed) break;
      if (!t.lost && nodes.length) editor.chain().insertContentAt(t.at, nodes, { updateSelection: false }).run();
    }
    if (material.skipped.length && !controller.signal.aborted) void alertDialog(`Nicht mitgelesen (Format oder Größe): ${material.skipped.join(', ')}`);
  } catch (err) {
    if (!controller.signal.aborted) void alertDialog(err instanceof Error ? err.message : String(err));
  } finally {
    note.remove();
    editor.off('transaction', follow);
    editor.off('destroy', stop);
    window.removeEventListener('keydown', onKey);
    running = null;
  }
}

export async function answerAtCursor(editor: Editor) {
  if (!editor.isEditable) return;
  const target = questionAtCursor(editor);
  if (!target) return alertDialog('Setz die Schreibmarke in eine Frage oder markiere sie.');
  await answer(editor, [target]);
}

export async function answerAll(editor: Editor) {
  if (!editor.isEditable) return;
  const targets = openQuestions(editor.state.doc);
  if (!targets.length) return alertDialog('Keine offenen Fragen gefunden.');
  await answer(editor, targets);
}
