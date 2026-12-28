import { storage, type Note } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { syncCompleted } from '@/editor/taskDueDate';

/** Eine Aufgabenzeile aus einem Dokument. */
export interface Task {
  noteId: string;
  /** Laufende Nummer unter allen Aufgaben des Dokuments – zum Wiederfinden beim Abhaken. */
  index: number;
  text: string;
  checked: boolean;
  dueDate: string | null;
  dueTime: string;
}

interface JsonNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
}

const parse = (content: string): JsonNode | null => {
  try {
    return JSON.parse(content) as JsonNode;
  } catch {
    return null;
  }
};

/** Alle Aufgaben-Knoten in Lesereihenfolge. */
function taskNodes(node: JsonNode, out: JsonNode[] = []): JsonNode[] {
  if (node.type === 'taskItem') out.push(node);
  node.content?.forEach((c) => taskNodes(c, out));
  return out;
}

/** Text der Zeile selbst, ohne Unteraufgaben. */
const ownText = (node: JsonNode): string => node.text ?? (node.content ?? []).filter((c) => c.type !== 'taskList').map(ownText).join('');

export function tasksOf(note: Note): Task[] {
  if (!note.content.includes('"taskItem"')) return [];
  const doc = parse(note.content);
  if (!doc) return [];
  return taskNodes(doc)
    .map((n, index) => ({
      noteId: note.id,
      index,
      text: ownText(n).trim(),
      checked: !!n.attrs?.checked,
      dueDate: (n.attrs?.dueDate as string | null) ?? null,
      dueTime: (n.attrs?.dueTime as string) ?? '',
    }))
    .filter((t) => t.text);
}

let writing: Promise<unknown> = Promise.resolve();

/**
 * Hakt eine Aufgabe im Dokument ab (oder wieder auf) und zieht den verknüpften Termin mit. Nacheinander:
 * Zwei schnelle Klicks in dasselbe Dokument läsen sonst beide den alten Stand, und ein Haken ginge verloren.
 * `false`, wenn nichts geschrieben wurde.
 */
export function setTaskChecked(task: Task, checked: boolean): Promise<boolean> {
  const run = writing.then(() => writeChecked(task, checked));
  writing = run.catch(() => undefined);
  return run;
}

async function writeChecked(task: Task, checked: boolean) {
  const note = await storage.getNote(task.noteId);
  const doc = note && parse(note.content);
  const node = doc && taskNodes(doc)[task.index];
  // Das Dokument hat sich inzwischen geändert: lieber nichts tun als die falsche Zeile abhaken.
  if (!doc || !node || ownText(node).trim() !== task.text) return false;
  node.attrs = { ...node.attrs, checked };
  await storage.updateNote(task.noteId, { content: JSON.stringify(doc) });
  await syncCompleted((node.attrs.eventId as string | null) ?? null, checked);
  notifyNotesChanged();
  return true;
}
