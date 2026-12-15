import { storage, type Note } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { ensureDailyNote } from './dailyNote';
import { createNote } from './actions';
import { getActiveNote } from './activeNote';

/** Wohin eine Schnellerfassung geht. */
export type CaptureTarget = 'inbox' | 'daily';

export const INBOX_TITLE = 'Eingang';
export const OPEN_CAPTURE_EVENT = 'mitschrift:open-capture';
export const openCapture = () => window.dispatchEvent(new Event(OPEN_CAPTURE_EVENT));

type J = Record<string, unknown>;
const URL_RE = /^https?:\/\/\S+$/i;
const TASK_RE = /^(?:[-*]\s*)?\[(?: |x)?\]\s*(.*)$/i;

/**
 * Wandelt getippten Text in Tiptap-Knoten: jede Zeile ein Absatz, `[] …` / `- [ ] …` ein Aufgabenpunkt,
 * eine alleinstehende Adresse ein Link. Leerzeilen trennen nur.
 */
export function captureNodes(raw: string): J[] {
  const out: J[] = [];
  let tasks: J[] | null = null;
  const flush = () => {
    if (tasks) out.push({ type: 'taskList', content: tasks });
    tasks = null;
  };
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const task = TASK_RE.exec(t);
    if (task && task[1]) {
      (tasks ??= []).push({ type: 'taskItem', attrs: { checked: /^\S*\[x\]/i.test(t) }, content: [{ type: 'paragraph', content: [{ type: 'text', text: task[1] }] }] });
      continue;
    }
    flush();
    const text: J = URL_RE.test(t) ? { type: 'text', text: t, marks: [{ type: 'link', attrs: { href: t } }] } : { type: 'text', text: t };
    out.push({ type: 'paragraph', content: [text] });
  }
  flush();
  return out;
}

async function inboxNote(): Promise<Note> {
  const hit = (await storage.listNotes()).find((n) => n.title === INBOX_TITLE && !n.parentId);
  if (hit) return hit;
  return createNote({ title: INBOX_TITLE, content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }) });
}

/** Hängt den Text ans Ende der Zielnotiz. Gibt die Notiz zurück, in der er gelandet ist. */
export async function capture(raw: string, target: CaptureTarget): Promise<Note | null> {
  const nodes = captureNodes(raw);
  if (!nodes.length) return null;
  const note = target === 'daily' ? await ensureDailyNote() : await inboxNote();

  // Liegt die Zielnotiz gerade offen, gehört der Inhalt dem Editor – sonst überschreibt dessen Speichern den Eintrag.
  const active = getActiveNote();
  if (active && active.note.id === note.id && active.editor && !active.editor.isDestroyed) {
    active.editor.chain().insertContentAt(active.editor.state.doc.content.size, nodes).run();
    return note;
  }

  let doc: { type: string; content?: J[] };
  try {
    doc = JSON.parse(note.content || '{"type":"doc","content":[]}');
  } catch {
    doc = { type: 'doc', content: [] };
  }
  const content = [...(doc.content ?? [])];
  // Einen leeren Schlussabsatz (frische Notiz) durch den Eintrag ersetzen statt dahinter zu lassen.
  const last = content[content.length - 1] as { type?: string; content?: unknown[] } | undefined;
  if (last?.type === 'paragraph' && !last.content?.length) content.pop();
  await storage.updateNote(note.id, { content: JSON.stringify({ ...doc, content: [...content, ...nodes] }) });
  notifyNotesChanged();
  return note;
}
