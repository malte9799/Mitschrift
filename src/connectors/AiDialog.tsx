import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { storage, type Note } from '@/storage';
import { getActiveNote } from '@/app/activeNote';
import { allCards, cardsOf } from '@/learn/cards';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import type { PMNode } from '@/export/model';
import { createNote } from '@/app/actions';
import { NAVIGATE_EVENT, noteHref } from '@/app/noteLinks';
import { PROVIDERS, ask } from './ai';
import { answerAll } from './answer';
import { KINDS, generatePrompt, parseGenerated, type Kind } from './generate';
import { noteMaterial } from './material';
import { useConnectorConfig } from './config';
import { sendToAnki } from './anki';
import { myOpenItems } from './github';
import { appendNodes, markdownNodes, parseContent } from './notes';
import { OPEN_AI_EVENT } from './events';

const SYSTEM = 'Du hilfst beim Lernen in einer Notiz-App. Antworte in der Sprache des Materials bzw. des Themas, sachlich und nur mit dem Gefragten. Erfinde nichts.';

const SUMMARY = 'Fasse das Material in wenigen Stichpunkten als Markdown zusammen.';

/** Einmal im Layout einbinden (nur in der App): KI-Assistent zur offenen Notiz, Anki und GitHub. */
export function AiDialogHost() {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [tab, setTab] = useState<'note' | 'topic'>('note');
  const [topic, setTopic] = useState('');
  const [kinds, setKinds] = useState<Kind[]>(['cards', 'quiz']);
  const [count, setCount] = useState(6);
  const [useNote, setUseNote] = useState(false);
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
    setOpen(false);
  };

  useEffect(() => {
    const onOpen = () => {
      const active = getActiveNote();
      reset();
      setQuestion('');
      setUseNote(false);
      setNote(active?.note ?? null);
      setTab(active ? 'note' : 'topic');
      setOpen(true);
    };
    window.addEventListener(OPEN_AI_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_AI_EVENT, onOpen);
  }, []);

  useFocusTrap(ref, open, () => ref.current?.querySelector('button') ?? null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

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

  /** Text und Anhänge der Notiz – bei offener Notiz aus dem Editor, der dem Speicher voraus sein kann. */
  async function material() {
    const fresh = (await storage.getNote(note!.id)) ?? note!;
    const active = getActiveNote();
    const doc =
      active?.note.id === note!.id && active.editor && !active.editor.isDestroyed
        ? (active.editor.getJSON() as PMNode)
        : ({ type: 'doc', content: parseContent(fresh.content) } as PMNode);
    return noteMaterial(doc);
  }

  async function request(signal: AbortSignal, task: string, withNote: boolean, json: boolean) {
    const m = withNote ? await material() : null;
    const answer = await ask({
      system: SYSTEM,
      prompt: m ? `<material titel=${JSON.stringify(note!.title)}>\n${m.text}\n</material>\n\n${task}` : task,
      files: m?.files,
      signal,
      onText: (t) => !signal.aborted && (json ? setStatus(`Schreibt … ${t.length} Zeichen`) : setPreview(t)),
    });
    return { answer, skipped: m?.skipped.length ? `Nicht mitgelesen: ${m.skipped.join(', ')}` : '' };
  }

  /** Zusammenfassung oder eigene Frage zur Notiz. */
  const text = (task: string) =>
    run(async (signal) => {
      const { answer, skipped } = await request(signal, task, true, false);
      const nodes = await markdownNodes(answer);
      if (signal.aborted) return;
      setStatus(skipped);
      setNodes(nodes);
    });

  /** Lern-Blöcke – aus der Notiz oder zu einem Thema. */
  const generate = (chosen: Kind[], about: string, withNote: boolean) =>
    run(async (signal) => {
      const { answer, skipped } = await request(signal, generatePrompt(chosen, count, about), withNote, true);
      const result = parseGenerated(answer, chosen);
      if (signal.aborted) return;
      setStatus(skipped);
      setPreview(result.preview);
      setNodes(result.nodes);
    });

  async function insert() {
    if (!nodes) return;
    if (note) {
      // Frisch laden: Die Notiz kann sich seit dem Öffnen geändert haben.
      const fresh = await storage.getNote(note.id);
      if (!fresh) return;
      await appendNodes(fresh, nodes);
    } else {
      const created = await createNote({ title: topic.trim() || 'Lernstoff', content: JSON.stringify({ type: 'doc', content: nodes }) });
      window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: noteHref(created.id) }));
    }
    close();
  }

  const answerOpen = () => {
    const editor = getActiveNote()?.editor;
    close();
    if (editor) void answerAll(editor);
  };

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
      {open && (
        <motion.div className="dialog-backdrop" onMouseDown={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div ref={ref} className="dialog ai-dialog" role="dialog" aria-modal="true" aria-label="KI-Assistent" onMouseDown={(e) => e.stopPropagation()} initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.97 }}>
            <h2>KI-Assistent</h2>
            <div className="ai-actions" role="tablist">
              <button type="button" role="tab" className={`b-btn${tab === 'note' ? ' b-btn-primary' : ''}`} aria-selected={tab === 'note'} disabled={!note || busy} onClick={() => { reset(); setTab('note'); }}>Zur Notiz</button>
              <button type="button" role="tab" className={`b-btn${tab === 'topic' ? ' b-btn-primary' : ''}`} aria-selected={tab === 'topic'} disabled={busy} onClick={() => { reset(); setTab('topic'); }}>Aus Thema</button>
            </div>
            <span className="ai-meta">
              {tab === 'note' && note ? `„${note.title || 'Ohne Titel'}“ samt Anhängen geht an ` : 'Anfrage geht an '}
              {PROVIDERS[config.provider]}
              {config.models[config.provider] ? ` · ${config.models[config.provider]}` : ''}
            </span>
            {tab === 'note' ? (
              <>
                <div className="ai-actions">
                  <button type="button" className="b-btn" disabled={busy} onClick={() => void text(SUMMARY)}>Zusammenfassen</button>
                  {(Object.keys(KINDS) as Kind[]).map((k) => (
                    <button key={k} type="button" className="b-btn" disabled={busy} onClick={() => void generate([k], '', true)}>{KINDS[k].label}</button>
                  ))}
                  <button type="button" className="b-btn" disabled={busy || !getActiveNote()?.editor?.isEditable} onClick={answerOpen}>Offene Fragen beantworten</button>
                </div>
                <form
                  className="ai-ask"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (question.trim()) void text(question.trim());
                  }}
                >
                  <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Eigene Frage zur Notiz …" aria-label="Eigene Frage" />
                  <button type="submit" className="b-btn" disabled={busy || !question.trim()}>Fragen</button>
                </form>
              </>
            ) : (
              <form
                className="ai-topic"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (topic.trim() && kinds.length) void generate(kinds, topic.trim(), useNote && !!note);
                }}
              >
                <div className="ai-ask">
                  <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Thema, z. B. „OSI-Modell, 11. Klasse“" aria-label="Thema" />
                  <select value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Anzahl je Art">
                    {[3, 6, 10, 15].map((n) => (
                      <option key={n} value={n}>{n} je Art</option>
                    ))}
                  </select>
                </div>
                <div className="ai-actions">
                  {(Object.keys(KINDS) as Kind[]).map((k) => (
                    <label key={k} className="ai-kind">
                      <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))} />
                      {KINDS[k].label}
                    </label>
                  ))}
                </div>
                {note && (
                  <label className="ai-kind">
                    <input type="checkbox" checked={useNote} onChange={(e) => setUseNote(e.target.checked)} />
                    Material dieser Notiz einbeziehen
                  </label>
                )}
                <button type="submit" className="b-btn" disabled={busy || !topic.trim() || !kinds.length}>Erstellen</button>
              </form>
            )}
            {preview && <div className="ai-preview">{preview}</div>}
            {(status || busy) && <span className="ai-meta" role="status">{status || 'Arbeitet …'}</span>}
            {note && tab === 'note' && (
              <div className="ai-actions ai-other">
                <button type="button" className="b-btn" disabled={busy} onClick={() => void anki(false)}>Karten an Anki</button>
                <button type="button" className="b-btn" disabled={busy} onClick={() => void anki(true)}>Alle Karten an Anki</button>
                <button type="button" className="b-btn" disabled={busy} onClick={() => void github()}>Meine GitHub-Issues</button>
              </div>
            )}
            <div className="dialog-actions">
              <button type="button" className="b-btn" onClick={busy ? reset : close}>{busy ? 'Abbrechen' : 'Schließen'}</button>
              <button type="button" className="b-btn b-btn-primary" disabled={!nodes || busy} onClick={() => void insert()}>{note ? 'In Notiz einfügen' : 'Als neue Notiz'}</button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
