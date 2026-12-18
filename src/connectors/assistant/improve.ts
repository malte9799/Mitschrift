/**
 * Text verbessern (Rechtschreibung oder Stil), ohne die Notiz neu aufzubauen: Die KI bekommt nur die
 * Textblöcke und schickt geänderte zurück. Beim Übernehmen werden die Blöcke als Korrektur-Block
 * festgehalten und nur die geänderten Wörter ersetzt – Formatierung, Bilder und Lern-Blöcke bleiben,
 * und die Änderungen sind markiert, bis man sie übernimmt oder zurücksetzt.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMDocNode } from '@tiptap/pm/model';
import { wordSteps } from '@/blocks/revision/diff';

export type ImproveKind = 'spelling' | 'style';

export interface Fix {
  /** Nummer des Textblocks in der Reihenfolge im Dokument. */
  i: number;
  old: string;
  text: string;
}

interface TextBlock {
  i: number;
  pos: number;
  node: PMDocNode;
  text: string;
}

/** Ohne Code, Formeln und Diagramm-Quelltext – die bleiben, wie sie sind. */
const SKIP = /^(codeBlock|mathBlock|mermaid)$/;

/** Textblöcke im Bereich (Auswahl oder ganze Notiz). */
function textBlocks(doc: PMDocNode, from = 0, to = doc.content.size): TextBlock[] {
  const out: TextBlock[] = [];
  let i = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const n = i++;
    if (!SKIP.test(node.type.name) && node.textContent.trim() && pos + node.nodeSize > from && pos < to) out.push({ i: n, pos, node, text: node.textContent });
    return false;
  });
  return out;
}

export interface ImproveScope {
  from: number;
  to: number;
  /** Nur die Auswahl statt der ganzen Notiz. */
  selection: boolean;
}

/** Ausgewählter Text – sonst die ganze Notiz. */
export function improveScope(editor: Editor): ImproveScope {
  const { from, to, empty } = editor.state.selection;
  return empty ? { from: 0, to: editor.state.doc.content.size, selection: false } : { from, to, selection: true };
}

const TASK: Record<ImproveKind, string> = {
  spelling: 'Korrigiere nur Rechtschreibung, Grammatik und Zeichensetzung. Ändere weder Inhalt noch Stil noch Fachbegriffe.',
  style: 'Verbessere Stil und Verständlichkeit: klarere Sätze, bessere Wortwahl, keine Wiederholungen. Inhalt und Fachbegriffe bleiben gleich, Stichpunkte bleiben Stichpunkte.',
};

export function improvePrompt(editor: Editor, kind: ImproveKind, scope: ImproveScope): { prompt: string; blocks: number } {
  const blocks = textBlocks(editor.state.doc, scope.from, scope.to);
  if (!blocks.length) throw new Error(scope.selection ? 'In der Auswahl steht kein Text.' : 'In der Notiz steht noch kein Text.');
  const list = blocks.map((b) => ({ i: b.i, text: b.text }));
  return {
    blocks: blocks.length,
    prompt: [
      TASK[kind],
      'Hier sind die Textblöcke der Notiz als JSON (i = Nummer). Jeder Block bleibt ein Block; füge keine Zeilenumbrüche ein.',
      JSON.stringify(list),
      'Antworte ausschließlich mit JSON dieser Form, nur mit geänderten Blöcken: {"changes":[{"i":0,"text":"ganzer neuer Text des Blocks"}]}',
    ].join('\n\n'),
  };
}

export function parseFixes(editor: Editor, answer: string): Fix[] {
  let data: { changes?: { i?: unknown; text?: unknown }[] };
  try {
    data = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)) as typeof data;
  } catch {
    throw new Error('Die Antwort ließ sich nicht lesen. Versuch es noch einmal.');
  }
  const byIndex = new Map(textBlocks(editor.state.doc).map((b) => [b.i, b]));
  const fixes: Fix[] = [];
  for (const c of data.changes ?? []) {
    const block = typeof c.i === 'number' ? byIndex.get(c.i) : undefined;
    const text = typeof c.text === 'string' ? c.text.replace(/\s*\n\s*/g, ' ') : '';
    if (block && text.trim() && text !== block.text) fixes.push({ i: block.i, old: block.text, text });
  }
  return fixes;
}

/** Position im Dokument für ein Zeichen-Offset im Textinhalt eines Blocks (nur Textknoten zählen). */
function textMap(block: TextBlock): (offset: number) => number {
  const runs: { offset: number; pos: number; len: number }[] = [];
  let offset = 0;
  block.node.descendants((n, pos) => {
    if (n.isText) {
      runs.push({ offset, pos: block.pos + 1 + pos, len: n.text!.length });
      offset += n.text!.length;
    }
  });
  return (o) => {
    for (const r of runs) if (o <= r.offset + r.len) return r.pos + (o - r.offset);
    const last = runs[runs.length - 1];
    return last ? last.pos + last.len : block.pos + 1;
  };
}

/** Übernimmt die Änderungen als markierte Korrektur. Gibt die Zahl der übernommenen Blöcke zurück. */
export function applyFixes(editor: Editor, fixes: Fix[]): number {
  if (!editor.isEditable) throw new Error('Die Notiz ist gerade nicht bearbeitbar (Lernmodus?).');
  // Nur Blöcke, die seitdem niemand geändert hat.
  const current = new Map(textBlocks(editor.state.doc).map((b) => [b.i, b]));
  const valid = fixes.filter((f) => current.get(f.i)?.text === f.old);
  if (!valid.length) throw new Error('Der Text hat sich inzwischen geändert. Lass ihn noch einmal prüfen.');
  let applied = 0;
  editor
    .chain()
    .lockBlocks(valid.map((f) => current.get(f.i)!.pos + 1))
    .command(({ tr }) => {
      // Nach dem Festhalten neu suchen: die Blöcke liegen jetzt im Korrektur-Block.
      const blocks = new Map(textBlocks(tr.doc).map((b) => [b.i, b]));
      const edits: { from: number; to: number; text: string }[] = [];
      for (const f of valid) {
        const block = blocks.get(f.i);
        if (!block || block.text !== f.old) continue;
        const at = textMap(block);
        let offset = 0;
        let pending: { from: number; to: number; text: string } | null = null;
        const flush = () => {
          if (pending) edits.push({ from: at(pending.from), to: at(pending.to), text: pending.text });
          pending = null;
        };
        for (const step of wordSteps(f.old, f.text)) {
          if (step.op === 'same') {
            flush();
            offset += step.text.length;
          } else if (step.op === 'del') {
            pending ??= { from: offset, to: offset, text: '' };
            offset += step.text.length;
            pending.to = offset;
          } else {
            pending ??= { from: offset, to: offset, text: '' };
            pending.text += step.text;
          }
        }
        flush();
        applied++;
      }
      // Von hinten nach vorn, damit die Positionen davor gültig bleiben.
      for (const e of edits.sort((a, b) => b.from - a.from)) {
        if (e.text) tr.insertText(e.text, e.from, e.to);
        else tr.delete(e.from, e.to);
      }
      return true;
    })
    .run();
  return applied;
}
