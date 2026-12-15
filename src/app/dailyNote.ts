import { storage, type Note, type NotePatch } from '@/storage';
import { notifyTagsChanged } from '@/hooks/useTags';
import { createNote } from './actions';

export const DAILY_TAG = 'Tagesnotiz';

/** Titel einer Tagesnotiz: das Datum als `JJJJ-MM-TT` (lokale Zeit) – so findet man sie wieder und sie sortiert sich von selbst. */
export const dailyTitle = (d: Date = new Date()) => d.toLocaleDateString('sv-SE');

/** Die Tagesnotiz zu einem Datum, falls schon angelegt. */
export const findDailyNote = (notes: Note[], iso: string) => notes.find((n) => n.title === iso);

type J = Record<string, unknown>;
const text = (t: string): J => ({ type: 'text', text: t });
const h2 = (t: string): J => ({ type: 'heading', attrs: { level: 2 }, content: [text(t)] });
const emptyTask: J = { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] };

function dailyContent(): string {
  return JSON.stringify({ type: 'doc', content: [h2('Aufgaben'), emptyTask, h2('Notizen'), { type: 'paragraph' }] });
}

async function dailyTagId(): Promise<string> {
  const tags = await storage.listTags();
  const hit = tags.find((t) => t.name.toLowerCase() === DAILY_TAG.toLowerCase());
  if (hit) return hit.id;
  const tag = await storage.createTag(DAILY_TAG, 'teal');
  notifyTagsChanged();
  return tag.id;
}

/** Öffnet (und legt bei Bedarf an) die Tagesnotiz für ein Datum; gibt die Notiz zurück. */
export async function ensureDailyNote(iso: string = dailyTitle()): Promise<Note> {
  const existing = findDailyNote(await storage.listNotes(), iso);
  if (existing) return existing;
  const init: NotePatch = { title: iso, content: dailyContent(), tags: [await dailyTagId()] };
  return createNote(init);
}
