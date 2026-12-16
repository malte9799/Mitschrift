/** Gemeinsame Helfer: Notizinhalt als Markdown lesen und Markdown an Notizen anhängen. */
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
  const active = getActiveNote();
  const nodes =
    active?.note.id === note.id && active.editor && !active.editor.isDestroyed
      ? ((active.editor.getJSON() as PMNode).content ?? [])
      : parseContent(note.content);
  return blocksToMarkdown(nodes);
}

export async function markdownNodes(markdown: string): Promise<PMNode[]> {
  const [{ markdownToHtml }, { htmlToDoc }] = await Promise.all([import('@/editor/MarkdownClipboard'), import('@/import/htmlToDoc')]);
  return htmlToDoc(markdownToHtml(markdown)).content ?? [];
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
