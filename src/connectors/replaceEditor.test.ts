// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '@/storage';
import { noteExtensions } from '@/editor/extensions';

const open = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/app/activeNote', () => ({ getActiveNote: () => open.current }));
vi.mock('@/hooks/useNotes', () => ({ notifyNotesChanged: () => {} }));

const { markdownNodes, noteBlocks, noteMarkdown, replaceBlocks } = await import('./notes');
const { planReplacement } = await import('./replace');

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

async function openNote(markdown: string) {
  // Die Schreibmarke ist nur Anzeige und braucht Animationen, die jsdom nicht kennt.
  const extensions = noteExtensions.filter((e) => e.name !== 'ownCaret');
  editor = new Editor({ element: document.createElement('div'), extensions, content: { type: 'doc', content: await markdownNodes(markdown) } });
  const note = { id: 'n', content: '' } as Note;
  open.current = { note, editor };
  return note;
}

async function replace(note: Note, oldText: string, newText: string) {
  const before = noteBlocks(note);
  const { from, to, nodes } = await planReplacement(before, oldText, newText);
  await replaceBlocks(note, before, from, to, nodes);
}

describe('Ersetzen in der offenen Notiz', () => {
  const md = '## Stand\n\n| Version | Datum |\n| --- | --- |\n| 1.5.0 | 29.12. |\n\nEnde';

  it('ergänzt eine Tabellenzeile im Editor und lässt den Rest stehen', async () => {
    const note = await openNote(md);
    await replace(note, '| 1.5.0 | 29.12. |', '| 1.5.0 | 29.12. |\n| 1.5.1 | 31.12. |');
    const out = noteMarkdown(note);
    expect(out).toContain('| 1.5.0 | 29.12. |\n| 1.5.1 | 31.12. |');
    expect(out.startsWith('## Stand')).toBe(true);
    expect(out.trim().endsWith('Ende')).toBe(true);
    expect(out.match(/\| Version/g)).toHaveLength(1);
  });

  it('löscht einen Absatz, ohne die Nachbarn anzufassen', async () => {
    const note = await openNote('eins\n\nzwei\n\ndrei');
    await replace(note, 'zwei', '');
    expect(noteMarkdown(note)).not.toContain('zwei');
    expect(noteMarkdown(note)).toContain('eins');
    expect(noteMarkdown(note)).toContain('drei');
    expect(noteBlocks(note)).toHaveLength(2);
  });

  it('überschreibt nichts, was nach dem Planen getippt wurde', async () => {
    const note = await openNote('eins\n\nzwei');
    const before = noteBlocks(note);
    const { from, to, nodes } = await planReplacement(before, 'zwei', 'neu');
    editor!.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'getippt' }] });
    await expect(replaceBlocks(note, before, from, to, nodes)).rejects.toThrow('gerade geändert');
    expect(noteMarkdown(note)).toContain('zwei');
    expect(noteMarkdown(note)).not.toContain('neu');
  });
});
