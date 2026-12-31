import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, Tag } from '@/storage';

// Ein kleiner Speicher im Arbeitsspeicher statt IndexedDB/Ordner.
const db = vi.hoisted(() => ({ notes: [] as Note[], tags: [] as Tag[], created: [] as Note[], appended: [] as string[] }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('@/storage', () => ({
  storage: {
    listNotes: async () => db.notes,
    listTags: async () => db.tags,
    getNote: async (id: string) => db.notes.find((n) => n.id === id),
  },
}));
vi.mock('@/app/actions', () => ({
  tagColors: [{ value: 'blue' }],
  createTag: async (name: string) => ({ id: `t-${name}`, name, color: 'blue' }),
  createNote: async (patch: Partial<Note>) => {
    const note = { id: `new${db.created.length}`, title: '', content: '', folder: null, tags: [], starred: false, createdAt: 0, updatedAt: 0, ...patch } as Note;
    db.created.push(note);
    db.notes.push(note);
    return note;
  },
}));
vi.mock('./notes', () => ({
  noteMarkdown: (n: Note) => `Text von ${n.id}`,
  markdownNodes: async () => [],
  appendNodes: async (n: Note) => void db.appended.push(n.id),
  noteBlocks: () => [],
  replaceBlocks: async (n: Note) => void db.appended.push(n.id),
}));
vi.mock('./replace', () => ({ planReplacement: async () => ({ from: 0, to: 1, nodes: [] }) }));
vi.mock('./vaultKey', () => ({ currentVaultKey: () => 'app:test' }));

const { handleMcp } = await import('./mcp');
const { getConfig, setConfig } = await import('./config');
const { sharedIds } = await import('./scope');

const note = (id: string, parentId: string | null = null, tags: string[] = []): Note => ({ id, title: id, content: '', folder: null, parentId, tags, starred: false, createdAt: 0, updatedAt: 0 });

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = JSON.parse(await handleMcp(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })));
  const { text, isError } = res.result.content ? { text: res.result.content[0].text, isError: res.result.isError } : { text: '', isError: true };
  return { isError: !!isError, data: isError ? text : JSON.parse(text) };
}

beforeEach(() => {
  db.notes = [note('schule', null, ['t-s']), note('mathe', 'schule'), note('privat', null, ['t-p'])];
  db.tags = [{ id: 't-s', name: 'Schule', color: 'blue' } as Tag, { id: 't-p', name: 'Privat', color: 'red' } as Tag];
  db.created = [];
  db.appended = [];
  setConfig({ mcpWrite: true, mcpScope: { mode: 'selected', notes: { 'app:test': ['schule'] }, daily: false } });
});

describe('MCP-Werkzeuge halten die Freigabe ein', () => {
  it('list_notes und search_notes zeigen nur Freigegebenes mit Unterseiten', async () => {
    expect((await call('list_notes')).data.map((n: { id: string }) => n.id)).toEqual(['schule', 'mathe']);
    expect((await call('search_notes', { query: 'Text' })).data.map((n: { id: string }) => n.id)).toEqual(['schule', 'mathe']);
  });

  it('read_note und append_to_note auf Verborgenes schlagen fehl', async () => {
    expect((await call('read_note', { id: 'privat' })).isError).toBe(true);
    expect((await call('read_note', { id: 'mathe' })).isError).toBe(false);
    expect((await call('append_to_note', { id: 'privat', markdown: 'x' })).isError).toBe(true);
    expect(db.appended).toEqual([]);
  });

  it('replace_in_note braucht Freigabe und Schreibrecht', async () => {
    const args = { old_text: 'a', new_text: 'b' };
    expect((await call('replace_in_note', { id: 'privat', ...args })).isError).toBe(true);
    expect((await call('replace_in_note', { id: 'mathe', ...args })).isError).toBe(false);
    setConfig({ mcpWrite: false });
    expect((await call('replace_in_note', { id: 'mathe', ...args })).isError).toBe(true);
    expect(db.appended).toEqual(['mathe']);
  });

  it('list_tags nennt nur Tags freigegebener Notizen', async () => {
    expect((await call('list_tags')).data).toEqual(['Schule']);
  });

  it('create_note ohne Eltern gibt die neue Notiz frei, mit verborgenem Elternteil legt es nichts an', async () => {
    const made = await call('create_note', { title: 'Neu', markdown: 'x' });
    expect(made.isError).toBe(false);
    expect(sharedIds(getConfig().mcpScope, 'app:test')).toContain(made.data.id);
    const before = db.created.length;
    expect((await call('create_note', { title: 'Heimlich', markdown: 'x', parent_id: 'privat' })).isError).toBe(true);
    expect(db.created.length).toBe(before);
  });

  it('„Alle Dokumente“ zeigt alles', async () => {
    setConfig({ mcpScope: { ...getConfig().mcpScope, mode: 'all' } });
    expect((await call('list_notes')).data).toHaveLength(3);
  });
});
