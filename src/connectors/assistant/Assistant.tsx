/**
 * Assistent unten rechts: ein Chat mit der verbundenen KI zu allem rund um Mitschrift und die Notizen –
 * Hilfezentrum, Lernen, Schreiben. Antworten schreiben nie selbst in Notizen; das tun Knöpfe darunter.
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { storage } from '@/storage';
import { getActiveNote, useActiveNote } from '@/app/activeNote';
import { useFocus } from '@/app/focusMode';
import { allCards, cardsOf } from '@/learn/cards';
import type { PMNode } from '@/export/model';
import { createNote } from '@/app/actions';
import { NAVIGATE_EVENT, noteHref } from '@/app/noteLinks';
import { Icon, type IconName } from '@/ui/Icon';
import { AutoTextarea } from '@/ui/AutoTextarea';
import { showContextMenu } from '@/ui/contextMenu';
import { PROVIDERS, ask, type ChatTurn } from '../ai';
import { answerAll } from '../answer';
import { KINDS, generatePrompt, parseGenerated, type Kind } from '../generate';
import { noteMaterial, type Material } from '../material';
import { useConnectorConfig } from '../config';
import { sendToAnki } from '../anki';
import { myOpenItems } from '../github';
import { appendNodes, markdownNodes } from '../notes';
import { OPEN_AI_EVENT } from '../events';
import { MODES, systemPrompt, type Mode } from './context';
import { applyFixes, improvePrompt, improveScope, parseFixes, type Fix, type ImproveKind } from './improve';
import { Rich } from './Rich';
import { wordSteps } from '@/blocks/revision/diff';

interface Segment {
  kind: 'md' | 'draft';
  text: string;
  title?: string;
  nodes?: PMNode[];
}

/** Fertige Blöcke zum Einfügen (Lernstoff, GitHub). */
interface Result {
  title: string;
  preview: string;
  nodes: PMNode[];
}

interface Msg {
  id: number;
  role: 'user' | 'assistant';
  /** Anzeige (Nutzer) bzw. Rohtext der Antwort. */
  text: string;
  /** Was tatsächlich gefragt wurde, wenn es von der Anzeige abweicht (Schnellaktionen). */
  prompt?: string;
  pending?: boolean;
  error?: string;
  info?: string;
  segments?: Segment[];
  result?: Result;
  fixes?: { list: Fix[]; noteId: string };
  /** Rückmeldung je Knopf, z. B. „Eingefügt“. */
  done?: Record<string, string>;
}

const go = (href: string) => window.dispatchEvent(new CustomEvent(NAVIGATE_EVENT, { detail: href }));

/** `<notiz titel="…">…</notiz>` wird zur Karte mit Knöpfen; der Rest ist normaler Text. */
function splitReply(raw: string): Segment[] {
  const out: Segment[] = [];
  const re = /<notiz(?:\s+titel=(?:"([^"]*)"|'([^']*)'))?\s*>([\s\S]*?)(?:<\/notiz>|$)/g;
  let last = 0;
  for (const m of raw.matchAll(re)) {
    if (m.index > last) out.push({ kind: 'md', text: raw.slice(last, m.index) });
    out.push({ kind: 'draft', title: (m[1] ?? m[2] ?? '').trim(), text: m[3].trim() });
    last = m.index + m[0].length;
  }
  if (last < raw.length) out.push({ kind: 'md', text: raw.slice(last) });
  return out.filter((s) => s.text.trim());
}

/** Während des Schreibens: Text ohne die Steuer-Tags. */
const streamingText = (raw: string) => raw.replace(/<notiz(?:\s+titel=(?:"[^"]*"|'[^']*'))?\s*>/g, '\n').replace(/<\/notiz>/g, '\n').replace(/<\/?n[a-z]*$/, '');

/** Text und Anhänge der offenen Notiz – aus dem Editor, der dem Speicher voraus sein kann. */
async function openMaterial(): Promise<{ id: string; title: string; m: Material } | null> {
  const active = getActiveNote();
  if (!active) return null;
  const doc: PMNode =
    active.editor && !active.editor.isDestroyed
      ? (active.editor.getJSON() as PMNode)
      : { type: 'doc', content: (JSON.parse((await storage.getNote(active.note.id))?.content ?? active.note.content) as PMNode).content ?? [] };
  return { id: active.note.id, title: active.note.title, m: await noteMaterial(doc) };
}

interface Suggestion {
  icon: IconName;
  label: string;
  run: () => void;
  accent?: boolean;
}

let nextId = 1;

const KIND_ICONS: Record<Kind, IconName> = { cards: 'cards', quiz: 'quiz', cloze: 'cloze', matching: 'compare', ordering: 'steps', freetext: 'pencil' };

export function AssistantHost() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('auto');
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState(false);
  /** Nach „… zu einem Thema“: die nächste Eingabe ist das Thema für diese Lern-Blöcke. */
  const [topicKinds, setTopicKinds] = useState<Kind[] | null>(null);
  const abort = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputEl = () => panelRef.current?.querySelector<HTMLTextAreaElement>('textarea[data-assistant-input]') ?? null;
  const active = useActiveNote();
  const focus = useFocus();
  const config = useConnectorConfig();
  const editable = !!active?.editor && !active.learning && active.editor.isEditable;

  // ⌥⌘A und der Menüeintrag öffnen bzw. schließen den Assistenten.
  useEffect(() => {
    const onToggle = () => setOpen((o) => !o);
    window.addEventListener(OPEN_AI_EVENT, onToggle);
    return () => window.removeEventListener(OPEN_AI_EVENT, onToggle);
  }, []);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputEl()?.focus());
    else setPicker(false);
  }, [open]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  const update = (id: number, patch: Partial<Msg> | ((m: Msg) => Partial<Msg>)) =>
    setMsgs((all) => all.map((m) => (m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m)));

  const stop = () => {
    abort.current?.abort();
    abort.current = null;
    setBusy(false);
  };

  const newChat = () => {
    stop();
    setMsgs([]);
    setInput('');
    setTopicKinds(null);
  };

  /** Startet eine Anfrage: Nutzer-Beitrag + leere Antwort, die `work` füllt. */
  async function start(display: string, work: (signal: AbortSignal, id: number, history: ChatTurn[]) => Promise<Partial<Msg>>, prompt?: string) {
    if (busy) return;
    // Nur vollständige Paare (Frage + brauchbare Antwort): Die Dienste wollen Nutzer und KI im Wechsel.
    const history: ChatTurn[] = [];
    msgs.forEach((m, i) => {
      const reply = msgs[i + 1];
      if (m.role !== 'user' || !reply || reply.role !== 'assistant' || reply.pending || reply.error || !reply.text.trim()) return;
      history.push({ role: 'user', text: m.prompt ?? m.text }, { role: 'assistant', text: reply.text });
    });
    const userId = nextId++;
    const id = nextId++;
    setMsgs((all) => [...all, { id: userId, role: 'user', text: display, prompt }, { id, role: 'assistant', text: '', pending: true }]);
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    try {
      const patch = await work(controller.signal, id, history);
      if (!controller.signal.aborted) update(id, { ...patch, pending: false });
    } catch (err) {
      update(id, controller.signal.aborted ? { pending: false, info: 'Abgebrochen.' } : { pending: false, error: err instanceof Error ? err.message : String(err) });
    } finally {
      if (abort.current === controller) {
        abort.current = null;
        setBusy(false);
      }
    }
  }

  /** Normale Chat-Frage – mit Kontext je nach Modus. */
  const chat = (display: string, prompt = display) =>
    start(
      display,
      async (signal, id, history) => {
        const note = mode === 'help' ? null : await openMaterial();
        const question = [...history.slice(-2).map((t) => t.text), prompt].join('\n');
        const system = await systemPrompt({ mode, question, note: note && { id: note.id, title: note.title, text: note.m.text } });
        const answer = await ask({
          system,
          history,
          prompt,
          files: note?.m.files,
          signal,
          onText: (t) => !signal.aborted && update(id, { text: t }),
        });
        const segments = splitReply(answer);
        for (const s of segments) s.nodes = await markdownNodes(s.text);
        return { text: answer, segments, info: note?.m.skipped.length ? `Nicht mitgelesen: ${note.m.skipped.join(', ')}` : undefined };
      },
      prompt === display ? undefined : prompt,
    );

  /** Lernstoff als echte Lern-Blöcke – aus der offenen Notiz oder zu einem Thema. */
  const learn = (kinds: Kind[], topic = '') =>
    start(`${kinds.map((k) => KINDS[k].label).join(' und ')} erstellen${topic ? ` zu „${topic}“` : ''}`, async (signal, id) => {
      const note = topic ? null : await openMaterial();
      if (!note && !topic) throw new Error('Öffne eine Notiz oder nenne ein Thema.');
      const task = generatePrompt(kinds, 6, topic);
      const answer = await ask({
        system: 'Du erstellst Lernmaterial in einer Notiz-App. Antworte in der Sprache des Materials bzw. des Themas. Erfinde nichts.',
        prompt: note ? `<material titel=${JSON.stringify(note.title)}>\n${note.m.text}\n</material>\n\n${task}` : task,
        files: note?.m.files,
        signal,
        onText: (t) => !signal.aborted && update(id, { info: `Schreibt … ${t.length} Zeichen` }),
      });
      const r = parseGenerated(answer, kinds);
      return { text: `Lernstoff erstellt (${kinds.map((k) => KINDS[k].label).join(', ')}).`, result: { title: topic || 'Lernstoff', preview: r.preview, nodes: r.nodes }, info: undefined };
    });

  /** Rechtschreibung oder Stil – als markierte Korrektur, erst nach Klick. */
  const improve = (kind: ImproveKind) =>
    start(kind === 'spelling' ? 'Rechtschreibung und Grammatik verbessern' : 'Stil verbessern', async (signal, id) => {
      const a = getActiveNote();
      if (!a?.editor || a.editor.isDestroyed) throw new Error('Öffne zuerst eine Notiz.');
      const scope = improveScope(a.editor);
      const { prompt, blocks } = improvePrompt(a.editor, kind, scope);
      update(id, { info: `Prüft ${blocks} Absätze${scope.selection ? ' der Auswahl' : ''} …` });
      const answer = await ask({
        system: 'Du bist Lektor in einer Notiz-App. Antworte nur mit dem verlangten JSON.',
        prompt,
        signal,
        onText: () => undefined,
      });
      const list = parseFixes(a.editor, answer);
      return list.length
        ? { text: `${list.length} Absätze verbessert.`, fixes: { list, noteId: a.note.id }, info: undefined }
        : { text: 'Alles in Ordnung – nichts zu verbessern.', info: undefined };
    });

  const simple = (display: string, work: () => Promise<Partial<Msg>>) => start(display, () => work());

  const anki = (all: boolean) =>
    simple(all ? 'Alle Karten an Anki übergeben' : 'Karten dieser Notiz an Anki übergeben', async () => {
      const a = getActiveNote();
      const editor = a?.editor;
      const cards = all
        ? allCards(await storage.listNotes())
        : a
          ? cardsOf(editor && !editor.isDestroyed ? { ...a.note, content: JSON.stringify(editor.getJSON()), updatedAt: Date.now() } : a.note)
          : [];
      if (!cards.length) throw new Error('Keine Karteikarten gefunden.');
      const { added, skipped } = await sendToAnki(cards);
      return { text: `${added} Karten an Anki übergeben${skipped ? `, ${skipped} waren schon da` : ''}.` };
    });

  const github = () =>
    simple('Meine GitHub-Issues', async () => {
      const nodes = await myOpenItems();
      if (!nodes.length) throw new Error('Dir ist gerade nichts zugewiesen.');
      return { text: 'Deine offenen Issues und Pull Requests.', result: { title: 'GitHub', preview: `${nodes[0].content?.length ?? 0} offene Issues und Pull Requests`, nodes } };
    });

  // ---------- Übernehmen ----------

  async function insert(msg: Msg, key: string, nodes: PMNode[]) {
    const a = getActiveNote();
    if (!a) return;
    const editor = a.editor;
    if (editor && !editor.isDestroyed && editor.isEditable) {
      // Hinter den Block mit der Schreibmarke – sonst ans Ende.
      const { $to } = editor.state.selection;
      const at = $to.depth > 0 ? $to.after(1) : editor.state.doc.content.size;
      editor.chain().insertContentAt(at, nodes).run();
    } else {
      const fresh = await storage.getNote(a.note.id);
      if (!fresh) return;
      await appendNodes(fresh, nodes);
    }
    update(msg.id, (m) => ({ done: { ...m.done, [key]: 'Eingefügt' } }));
  }

  async function asNewNote(msg: Msg, key: string, title: string, nodes: PMNode[]) {
    const created = await createNote({ title: title || 'Neue Notiz', content: JSON.stringify({ type: 'doc', content: nodes }) });
    update(msg.id, (m) => ({ done: { ...m.done, [key]: 'Notiz angelegt' } }));
    go(noteHref(created.id));
  }

  function takeFixes(msg: Msg) {
    const a = getActiveNote();
    if (!msg.fixes) return;
    try {
      if (!a?.editor || a.note.id !== msg.fixes.noteId) throw new Error('Öffne dafür wieder die Notiz, die geprüft wurde.');
      const n = applyFixes(a.editor, msg.fixes.list);
      update(msg.id, (m) => ({ done: { ...m.done, fixes: `${n} Absätze als Korrektur markiert – im Korrektur-Block übernehmen oder zurücksetzen.` } }));
    } catch (err) {
      update(msg.id, { error: err instanceof Error ? err.message : String(err) });
    }
  }

  // ---------- Vorschläge ----------

  const ask_ = (label: string, prompt?: string) => () => void chat(label, prompt);
  const prefill = (text: string) => () => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = inputEl();
      el?.focus();
      el?.setSelectionRange(text.length, text.length);
    });
  };

  const suggestions = (): { title: string; items: Suggestion[] }[] => {
    const note = !!active;
    if (mode === 'help') {
      return [
        {
          title: 'Hilfezentrum-Themen',
          items: [
            { icon: 'sparkle', label: 'Erste Schritte', run: ask_('Erste Schritte', 'Wie fange ich mit Mitschrift an? Erklär mir kurz die wichtigsten ersten Schritte.') },
            { icon: 'info', label: 'Funktion erklären', run: prefill('Wie funktioniert ') },
            { icon: 'wand', label: 'Verwendung des KI-Assistenten', run: ask_('Verwendung des KI-Assistenten', 'Was kann der KI-Assistent in Mitschrift, und wie richte ich ihn ein?') },
            { icon: 'cards', label: 'Lernen mit Mitschrift', run: ask_('Lernen mit Mitschrift', 'Wie lerne ich mit Mitschrift? Erklär Lernmodus, Lern-Blöcke und Karten wiederholen.') },
            { icon: 'folder', label: 'Notizen organisieren', run: ask_('Notizen organisieren', 'Wie organisiere ich meine Notizen (Ordner, Tags, Verknüpfungen, Suche)?') },
            { icon: 'user', label: 'Teilen und Sync', run: ask_('Teilen und Sync', 'Wie teile ich Notizen und wie funktioniert der Sync?') },
            { icon: 'noteCard', label: 'Vorlagen verwenden', run: ask_('Vorlagen verwenden', 'Wie benutze und erstelle ich Vorlagen?') },
          ],
        },
      ];
    }
    if (mode === 'learn') {
      return [
        {
          title: note ? 'Mit dieser Notiz lernen' : 'Lernen',
          items: note
            ? [
                { icon: 'play', label: 'Lernmodus starten', run: () => getActiveNote()?.setLearning(true) },
                { icon: 'quiz', label: 'Frag mich ab', run: ask_('Frag mich ab', 'Frag mich zum Inhalt der offenen Notiz ab. Eine Frage nach der anderen.') },
                { icon: 'sparkle', label: 'Einfach erklären', run: ask_('Einfach erklären', 'Erklär mir den Inhalt der offenen Notiz so einfach wie möglich, mit einem Beispiel.') },
              ]
            : [
                { icon: 'cards', label: 'Karten wiederholen', run: () => go('/lernen') },
                { icon: 'sparkle', label: 'Thema erklären', run: prefill('Erklär mir ') },
              ],
        },
        {
          title: note ? 'Lern-Blöcke aus der Notiz' : 'Lern-Blöcke zu einem Thema',
          items: (Object.keys(KINDS) as Kind[]).map((k) => ({ icon: KIND_ICONS[k], label: KINDS[k].label, run: learnKind([k]) })),
        },
      ];
    }
    const forNote: Suggestion[] = note
      ? [
          { icon: 'list', label: 'Zusammenfassung erstellen', run: ask_('Zusammenfassung erstellen', 'Fasse die offene Notiz in wenigen Stichpunkten zusammen. Gib die Zusammenfassung als <notiz titel="Zusammenfassung">…</notiz> aus.') },
          { icon: 'check', label: 'Rechtschreibung und Grammatik verbessern', run: () => void improve('spelling') },
          ...(mode === 'write'
            ? [
                { icon: 'wand' as const, label: 'Stil verbessern', run: () => void improve('style') },
                { icon: 'heading' as const, label: 'Gliederung vorschlagen', run: ask_('Gliederung vorschlagen', 'Schlag eine klare Gliederung für die offene Notiz vor und gib sie als <notiz titel="Gliederung">…</notiz> aus.') },
                { icon: 'pencil' as const, label: 'Stichpunkte ausformulieren', run: ask_('Stichpunkte ausformulieren', 'Formuliere die Stichpunkte der offenen Notiz als zusammenhängenden Text aus und gib ihn als <notiz titel="Ausformuliert">…</notiz> aus.') },
              ]
            : [{ icon: 'cards' as const, label: 'Karteikarten und Quiz erstellen', run: learnKind(['cards', 'quiz']) }]),
          ...(editable ? [{ icon: 'quiz' as const, label: 'Offene Fragen beantworten', run: () => getActiveNote()?.editor && void answerAll(getActiveNote()!.editor!) }] : []),
        ]
      : [];
    const general: Suggestion[] = [
      ...(mode === 'auto' ? [{ icon: 'sparkle' as const, label: 'Wie kann mir der Assistent helfen?', accent: true, run: ask_('Wie kann mir der Assistent helfen?', 'Was kannst du in Mitschrift alles für mich tun? Kurz und mit Beispielen.') }] : []),
      { icon: 'note', label: 'Neue Notiz zu einem Thema', run: prefill('Erstelle eine Notiz über ') },
      ...(!note && mode === 'auto' ? [{ icon: 'cards' as const, label: 'Karteikarten und Quiz zu einem Thema', run: learnKind(['cards', 'quiz']) }] : []),
      { icon: 'search', label: 'Notizen durchsuchen', run: prefill('Finde meine Notizen zu ') },
    ];
    return [...(forNote.length ? [{ title: `Zu „${active!.note.title || 'Ohne Titel'}“`, items: forNote }] : []), { title: 'Vorschläge', items: general }];
  };

  const menu = (e: React.MouseEvent) =>
    showContextMenu(e, [
      { label: 'Neuer Chat', disabled: !msgs.length, action: newChat },
      { type: 'separator' },
      { label: 'Karten dieser Notiz an Anki', disabled: !active || busy, action: () => void anki(false) },
      { label: 'Alle Karten an Anki', disabled: busy, action: () => void anki(true) },
      { label: 'Meine GitHub-Issues', disabled: busy, action: () => void github() },
      { type: 'separator' },
      { label: 'KI-Dienst einstellen …', action: () => go('/einstellungen/konnektoren') },
    ]);

  const submit = () => {
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    if (topicKinds) {
      setTopicKinds(null);
      void learn(topicKinds, text);
    } else void chat(text);
  };

  /** Lern-Blöcke einer Art: aus der offenen Notiz, sonst erst nach dem Thema fragen. */
  const learnKind = (kinds: Kind[]) => () => {
    if (getActiveNote()) return void learn(kinds);
    setTopicKinds(kinds);
    requestAnimationFrame(() => inputEl()?.focus());
  };

  if (focus.on) return null;

  const model = config.models[config.provider];

  return (
    <div className="as-dock">
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key="panel"
            ref={panelRef}
            className="as-panel"
            // Kein Dialog: Er bleibt neben der Arbeit offen und soll Esc anderer Fenster nicht blockieren.
            role="complementary"
            aria-label="Assistent"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !e.defaultPrevented) {
                e.stopPropagation();
                if (picker) setPicker(false);
                else if (topicKinds) setTopicKinds(null);
                else setOpen(false);
              }
            }}
          >
            <div className="as-head">
              <button type="button" className="as-round" onClick={menu} aria-label="Mehr" title="Mehr">
                <Icon name="more" />
              </button>
              <button type="button" className="as-title" onClick={() => setPicker((p) => !p)} aria-haspopup="listbox" aria-expanded={picker} title="Modus wählen">
                {msgs.length ? MODES[mode].label : mode === 'auto' ? 'Neuer Chat' : MODES[mode].label}
                <Icon name="chevron" />
              </button>
              <button type="button" className="as-round" onClick={() => setOpen(false)} aria-label="Schließen" title="Schließen (Esc)">
                <Icon name="x" />
              </button>
              {picker && (
                <div className="as-picker" role="listbox" aria-label="Modus">
                  <span className="as-picker-label">Modus</span>
                  {(Object.keys(MODES) as Mode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="option"
                      aria-selected={m === mode}
                      onClick={() => {
                        setMode(m);
                        setPicker(false);
                        inputEl()?.focus();
                      }}
                    >
                      <span className="as-check">{m === mode && <Icon name="check" />}</span>
                      <span>
                        <b>{MODES[m].label}</b>
                        <small>{MODES[m].hint}</small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="as-list" ref={listRef}>
              {!msgs.length ? (
                <div className="as-empty">
                  {suggestions().map((g) => (
                    <div key={g.title} className="as-group">
                      <h3>{g.title}</h3>
                      {g.items.map((s) => (
                        <button key={s.label} type="button" className={`as-sugg${s.accent ? ' is-accent' : ''}`} disabled={busy} onClick={s.run}>
                          <Icon name={s.icon} />
                          <span>{s.label}</span>
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                msgs.map((m) =>
                  m.role === 'user' ? (
                    <div key={m.id} className="as-msg is-user">
                      {m.text}
                    </div>
                  ) : (
                    <AssistantMsg key={m.id} m={m} canInsert={!!active} canFix={editable} onInsert={insert} onNew={asNewNote} onFix={takeFixes} />
                  ),
                )
              )}
            </div>

            <form
              className="as-input"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {topicKinds && (
                <div className="as-topic">
                  <Icon name={KIND_ICONS[topicKinds[0]]} />
                  <span>{topicKinds.map((k) => KINDS[k].label).join(' und ')} zu einem Thema</span>
                  <button type="button" onClick={() => setTopicKinds(null)} aria-label="Abbrechen" title="Abbrechen (Esc)">
                    <Icon name="x" />
                  </button>
                </div>
              )}
              <AutoTextarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    submit();
                  }
                }}
                placeholder={
                  topicKinds
                    ? `Thema für ${topicKinds.map((k) => KINDS[k].label).join(' und ')}, z. B. „OSI-Modell“`
                    : mode === 'help'
                      ? 'Um Hilfe bitten'
                      : active
                        ? 'Frag etwas zu dieser Notiz …'
                        : 'Frag den Assistenten …'
                }
                aria-label="Nachricht an den Assistenten"
                // AutoTextarea reicht keinen Ref durch – gefunden wird das Feld hierüber.
                data-assistant-input=""
              />
              <div className="as-input-row">
                <button type="button" className="as-chip" onClick={() => setPicker((p) => !p)} title="Modus wählen">
                  <Icon name="sparkle" />
                  {MODES[mode].label}
                </button>
                <span className="as-model" title="Einstellungen → Konnektoren">
                  {PROVIDERS[config.provider]}
                  {model ? ` · ${model}` : ''}
                </span>
                {busy ? (
                  <button type="button" className="as-send" onClick={stop} aria-label="Abbrechen" title="Abbrechen">
                    <Icon name="pause" />
                  </button>
                ) : (
                  <button type="submit" className="as-send" disabled={!input.trim()} aria-label="Senden" title="Senden (↩)">
                    <Icon name="arrowUp" />
                  </button>
                )}
              </div>
            </form>
          </motion.div>
        ) : (
          <motion.button
            key="fab"
            type="button"
            className="as-fab"
            onClick={() => setOpen(true)}
            title="Assistent (⌥⌘A)"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15 }}
          >
            <span className="as-orb" aria-hidden="true" />
            Assistent
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

interface MsgProps {
  m: Msg;
  canInsert: boolean;
  canFix: boolean;
  onInsert: (m: Msg, key: string, nodes: PMNode[]) => Promise<void>;
  onNew: (m: Msg, key: string, title: string, nodes: PMNode[]) => Promise<void>;
  onFix: (m: Msg) => void;
}

function Actions({ m, k, title, nodes, canInsert, onInsert, onNew }: { m: Msg; k: string; title: string; nodes: PMNode[] } & Pick<MsgProps, 'canInsert' | 'onInsert' | 'onNew'>) {
  const done = m.done?.[k];
  if (done) return <span className="as-done"><Icon name="check" />{done}</span>;
  return (
    <div className="as-actions">
      {canInsert && (
        <button type="button" className="b-btn" onClick={() => void onInsert(m, k, nodes)}>
          In Notiz einfügen
        </button>
      )}
      <button type="button" className={`b-btn${canInsert ? '' : ' b-btn-primary'}`} onClick={() => void onNew(m, k, title, nodes)}>
        Als neue Notiz
      </button>
    </div>
  );
}

function AssistantMsg({ m, canInsert, canFix, onInsert, onNew, onFix }: MsgProps) {
  const showText = m.pending ? streamingText(m.text) : '';
  return (
    <div className="as-msg is-assistant">
      {m.pending && !m.text && <span className="as-thinking" role="status">{m.info ?? 'Denkt nach …'}</span>}
      {m.pending && m.text && <div className="as-stream">{showText}</div>}
      {!m.pending &&
        (m.segments ?? []).map((s, i) =>
          s.kind === 'md' ? (
            <Rich key={i} nodes={s.nodes ?? []} />
          ) : (
            <div key={i} className="as-card">
              {s.title && <div className="as-card-title">{s.title}</div>}
              <Rich nodes={s.nodes ?? []} />
              <Actions m={m} k={`d${i}`} title={s.title ?? ''} nodes={s.nodes ?? []} canInsert={canInsert} onInsert={onInsert} onNew={onNew} />
            </div>
          ),
        )}
      {!m.pending && !m.segments && m.text && <p>{m.text}</p>}
      {m.result && (
        <div className="as-card">
          <pre className="as-preview">{m.result.preview}</pre>
          <Actions m={m} k="result" title={m.result.title} nodes={m.result.nodes} canInsert={canInsert} onInsert={onInsert} onNew={onNew} />
        </div>
      )}
      {m.fixes && (
        <div className="as-card">
          <ul className="as-fixes">
            {m.fixes.list.slice(0, 30).map((f) => (
              <li key={f.i}>
                <Diff old={f.old} text={f.text} />
              </li>
            ))}
          </ul>
          {m.fixes.list.length > 30 && <span className="as-meta">… und {m.fixes.list.length - 30} weitere</span>}
          {m.done?.fixes ? (
            <span className="as-done"><Icon name="check" />{m.done.fixes}</span>
          ) : (
            <div className="as-actions">
              <button type="button" className="b-btn b-btn-primary" disabled={!canFix} onClick={() => onFix(m)}>
                Übernehmen
              </button>
              {!canFix && <span className="as-meta">Nur im Bearbeitungsmodus</span>}
            </div>
          )}
        </div>
      )}
      {m.info && !m.pending && <span className="as-meta">{m.info}</span>}
      {m.error && (
        <div className="as-error" role="alert">
          {m.error}
          {/(Schlüssel|Modell|Konnektoren|antwortet mit 401)/.test(m.error) && (
            <button type="button" className="b-btn" onClick={() => go('/einstellungen/konnektoren')}>
              KI-Dienst einrichten
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Kleine Wort-Vorschau der Änderung: Entferntes durchgestrichen, Neues hervorgehoben. */
function Diff({ old, text }: { old: string; text: string }) {
  return (
    <span>
      {wordSteps(old, text).map((s, i) => (s.op === 'same' ? <span key={i}>{s.text}</span> : s.op === 'del' ? <del key={i}>{s.text}</del> : <ins key={i}>{s.text}</ins>))}
    </span>
  );
}
