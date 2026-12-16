import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { storage, type Note } from '@/storage';
import { getActiveNote } from '@/app/activeNote';
import { allCards, cardsOf } from '@/learn/cards';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import type { PMNode } from '@/export/model';
import { PROVIDERS, ask, parseList } from './ai';
import { useConnectorConfig } from './config';
import { sendToAnki } from './anki';
import { myOpenItems } from './github';
import { appendNodes, markdownNodes, noteMarkdown } from './notes';
import { OPEN_AI_EVENT } from './events';

type Kind = 'summary' | 'cards' | 'quiz' | 'question';

const SYSTEM = 'Du hilfst beim Lernen in einer Notiz-App. Antworte in der Sprache der Notiz, sachlich und nur mit dem Gefragten. Erfinde nichts, was nicht zum Inhalt passt.';

const TASKS: Record<Exclude<Kind, 'question'>, string> = {
  summary: 'Fasse die Notiz in wenigen Stichpunkten als Markdown zusammen.',
  cards: 'Erstelle 5 bis 10 Karteikarten zum Inhalt. Antworte ausschließlich mit JSON: [{"front":"…","back":"…"}]',
  quiz: 'Erstelle 3 bis 6 Multiple-Choice-Fragen zum Inhalt. Antworte ausschließlich mit JSON: [{"question":"…","options":["…","…","…"],"correct":0,"why":"…"}] – `correct` ist der Index der richtigen Option.',
};

const s = (v: unknown) => (typeof v === 'string' ? v : '');

/** Antwort des Modells → Vorschautext und die Blöcke, die eingefügt würden. */
async function toResult(kind: Kind, answer: string): Promise<{ preview: string; nodes: PMNode[] }> {
  if (kind === 'cards') {
    const cards = (parseList(answer) as { front?: unknown; back?: unknown }[]).map((c) => ({ front: s(c?.front), back: s(c?.back) })).filter((c) => c.front && c.back);
    if (!cards.length) throw new Error('Es sind keine Karten entstanden.');
    return { preview: cards.map((c) => `• ${c.front}\n   → ${c.back}`).join('\n'), nodes: [{ type: 'flashcards', attrs: { title: '', cards } }] };
  }
  if (kind === 'quiz') {
    const questions = (parseList(answer) as { question?: unknown; options?: unknown; correct?: unknown; why?: unknown }[])
      .map((q) => ({ question: s(q?.question), options: Array.isArray(q?.options) ? q.options.map(s).filter(Boolean) : [], correct: Number(q?.correct) || 0, why: s(q?.why) }))
      .filter((q) => q.question && q.options.length > 1 && q.correct >= 0 && q.correct < q.options.length);
    if (!questions.length) throw new Error('Es sind keine Fragen entstanden.');
    return {
      preview: questions.map((q) => `${q.question}\n${q.options.map((o, i) => `  ${i === q.correct ? '✓' : '·'} ${o}`).join('\n')}`).join('\n\n'),
      nodes: [{ type: 'quiz', attrs: { questions } }],
    };
  }
  return { preview: answer, nodes: await markdownNodes(answer) };
}

/** Einmal im Layout einbinden (nur in der App): KI-Assistent zur offenen Notiz, Anki und GitHub. */
export function AiDialogHost() {
  const [note, setNote] = useState<Note | null>(null);
  const [question, setQuestion] = useState('');
  const [preview, setPreview] = useState('');
  const [nodes, setNodes] = useState<PMNode[] | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const config = useConnectorConfig();

  const reset = () => {
    abort.current?.abort();
    abort.current = null;
    setPreview('');
    setNodes(null);
    setStatus('');
    setBusy(false);
  };
  const close = () => {
    reset();
    setNote(null);
  };

  useEffect(() => {
    const onOpen = () => {
      const active = getActiveNote();
      if (!active) return;
      reset();
      setQuestion('');
      setNote(active.note);
    };
    window.addEventListener(OPEN_AI_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_AI_EVENT, onOpen);
  }, []);

  useFocusTrap(ref, !!note, () => ref.current?.querySelector('button') ?? null);

  useEffect(() => {
    if (!note) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [note]);

  /** Führt eine Aktion aus; ein Abbruch oder eine neuere Aktion verwirft ihr Ergebnis. */
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    reset();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    try {
      await work(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  }

  const generate = (kind: Kind) =>
    run(async (signal) => {
      const task = kind === 'question' ? question.trim() : TASKS[kind];
      if (!task) return;
      const json = kind === 'cards' || kind === 'quiz';
      const answer = await ask({
        system: SYSTEM,
        prompt: `<notiz titel=${JSON.stringify(note!.title)}>\n${noteMarkdown(note!)}\n</notiz>\n\n${task}`,
        signal,
        onText: (t) => !signal.aborted && (json ? setStatus(`Schreibt … ${t.length} Zeichen`) : setPreview(t)),
      });
      const result = await toResult(kind, answer);
      if (signal.aborted) return;
      setStatus('');
      setPreview(result.preview);
      setNodes(result.nodes);
    });

  async function insert() {
    // Frisch laden: Die Notiz kann sich seit dem Öffnen geändert haben.
    const fresh = await storage.getNote(note!.id);
    if (!fresh || !nodes) return;
    await appendNodes(fresh, nodes);
    close();
  }

  const anki = (all: boolean) =>
    run(async () => {
      const fresh = (await storage.getNote(note!.id)) ?? note!;
      const editor = getActiveNote()?.editor;
      const current = editor && !editor.isDestroyed ? { ...fresh, content: JSON.stringify(editor.getJSON()), updatedAt: Date.now() } : fresh;
      const cards = all ? allCards(await storage.listNotes()) : cardsOf(current);
      if (!cards.length) throw new Error('Keine Karteikarten gefunden.');
      const { added, skipped } = await sendToAnki(cards);
      setStatus(`${added} Karten an Anki übergeben${skipped ? `, ${skipped} waren schon da` : ''}.`);
    });

  const github = () =>
    run(async () => {
      const items = await myOpenItems();
      if (!items.length) throw new Error('Dir ist gerade nichts zugewiesen.');
      setPreview(`${items[0].content!.length} offene Issues und Pull Requests`);
      setNodes(items);
    });

  return (
    <AnimatePresence>
      {note && (
        <motion.div className="dialog-backdrop" onMouseDown={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div ref={ref} className="dialog ai-dialog" role="dialog" aria-modal="true" aria-label="KI-Assistent" onMouseDown={(e) => e.stopPropagation()} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}>
            <h2>KI-Assistent</h2>
            <span className="ai-meta">
              „{note.title || 'Ohne Titel'}“ geht an {PROVIDERS[config.provider]}
              {config.models[config.provider] ? ` · ${config.models[config.provider]}` : ''}
            </span>
            <div className="ai-actions">
              <button type="button" className="b-btn" disabled={busy} onClick={() => void generate('summary')}>Zusammenfassen</button>
              <button type="button" className="b-btn" disabled={busy} onClick={() => void generate('cards')}>Karteikarten</button>
              <button type="button" className="b-btn" disabled={busy} onClick={() => void generate('quiz')}>Quiz</button>
            </div>
            <form
              className="ai-ask"
              onSubmit={(e) => {
                e.preventDefault();
                void generate('question');
              }}
            >
              <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Eigene Frage zur Notiz …" aria-label="Eigene Frage" />
              <button type="submit" className="b-btn" disabled={busy || !question.trim()}>Fragen</button>
            </form>
            {preview && <div className="ai-preview">{preview}</div>}
            {(status || busy) && <span className="ai-meta" role="status">{status || 'Arbeitet …'}</span>}
            <div className="ai-actions ai-other">
              <button type="button" className="b-btn" disabled={busy} onClick={() => void anki(false)}>Karten an Anki</button>
              <button type="button" className="b-btn" disabled={busy} onClick={() => void anki(true)}>Alle Karten an Anki</button>
              <button type="button" className="b-btn" disabled={busy} onClick={() => void github()}>Meine GitHub-Issues</button>
            </div>
            <div className="dialog-actions">
              <button type="button" className="b-btn" onClick={busy ? reset : close}>{busy ? 'Abbrechen' : 'Schließen'}</button>
              <button type="button" className="b-btn b-btn-primary" disabled={!nodes || busy} onClick={() => void insert()}>In Notiz einfügen</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
