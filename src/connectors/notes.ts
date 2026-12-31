/** Gemeinsame Helfer: Notizinhalt als Markdown lesen und Markdown an Notizen anhängen oder ersetzen. */
import { storage, type Note } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { getActiveNote } from '@/app/activeNote';
import { blocksToMarkdown } from '@/export/text';
import type { PMNode } from '@/export/model';

export function parseContent(content: string): PMNode[] {
  try {
    return (JSON.parse(content) as PMNode).content ?? [];
  } catch {
    return [];
  }
}

/** Aktueller Inhalt – bei der offenen Notiz aus dem Editor, der dem Speicher voraus sein kann. */
export function noteMarkdown(note: Note): string {
  return blocksToMarkdown(noteBlocks(note));
}

export async function markdownNodes(markdown: string): Promise<PMNode[]> {
  const [{ markdownToHtml }, { htmlToDoc }] = await Promise.all([import('@/editor/MarkdownClipboard'), import('@/import/htmlToDoc')]);
  return htmlToDoc(markdownToHtml(markdown)).content ?? [];
}

/** Aktuelle Blöcke der Notiz – bei der offenen Notiz aus dem Editor. */
export function noteBlocks(note: Note): PMNode[] {
  const active = getActiveNote();
  return active?.note.id === note.id && active.editor && !active.editor.isDestroyed
    ? ((active.editor.getJSON() as PMNode).content ?? [])
    : parseContent(note.content);
}

/** Tauscht die Blöcke `from` bis vor `to` aus – über den Editor, wenn die Notiz gerade offen ist. */
export async function replaceBlocks(note: Note, before: PMNode[], from: number, to: number, nodes: PMNode[]) {
  // Seit dem Planen kann getippt worden sein: neu lesen und ab hier ohne `await` bis zur Änderung.
  const fresh = (await storage.getNote(note.id)) ?? note;
  const content = noteBlocks(fresh);
  if (JSON.stringify(content) !== JSON.stringify(before)) throw new Error('Die Notiz wurde gerade geändert. Mit read_note neu lesen und noch einmal versuchen.');
  const active = getActiveNote();
  const editor = active?.note.id === note.id && active.editor && !active.editor.isDestroyed ? active.editor : null;
  if (editor) {
    const { doc } = editor.state;
    let start = 0;
    for (let i = 0; i < from; i++) start += doc.child(i).nodeSize;
    let end = start;
    for (let i = from; i < to; i++) end += doc.child(i).nodeSize;
    if (nodes.length) editor.chain().insertContentAt({ from: start, to: end }, nodes).run();
    else editor.chain().deleteRange({ from: start, to: end }).run();
    // Die Lösch-Nachfrage kann die Änderung aufhalten – dann entscheidet der Mensch in der App.
    if (editor.state.doc === doc) throw new Error('Noch nicht geändert: In Mitschrift wartet eine Lösch-Nachfrage auf Bestätigung.');
    return;
  }
  content.splice(from, to - from, ...nodes);
  await storage.updateNote(note.id, { content: JSON.stringify({ type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }) });
  notifyNotesChanged();
}

/** Hängt Blöcke ans Ende der Notiz – über den Editor, wenn sie gerade offen ist. */
export async function appendNodes(note: Note, nodes: PMNode[]) {
  const active = getActiveNote();
  if (active?.note.id === note.id && active.editor && !active.editor.isDestroyed) {
    active.editor.chain().insertContentAt(active.editor.state.doc.content.size, nodes).run();
    return;
  }
  const content = parseContent(note.content);
  const last = content[content.length - 1];
  if (last?.type === 'paragraph' && !last.content?.length) content.pop();
  await storage.updateNote(note.id, { content: JSON.stringify({ type: 'doc', content: [...content, ...nodes] }) });
  notifyNotesChanged();
}
