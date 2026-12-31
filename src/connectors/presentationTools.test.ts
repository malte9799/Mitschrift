import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, Tag } from '@/storage';
import { deckFromContent, isPresentationContent, richText } from '@/blocks/presentation/model';

const db = vi.hoisted(() => ({ notes: [] as Note[], tags: [] as Tag[], appended: [] as string[] }));

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('@/hooks/useNotes', () => ({ notifyNotesChanged: vi.fn() }));
vi.mock('@/storage', () => ({
  storage: {
    listNotes: async () => db.notes,
    listTags: async () => db.tags,
    getNote: async (id: string) => db.notes.find((n) => n.id === id),
    updateNote: async (id: string, patch: Partial<Note>) => Object.assign(db.notes.find((n) => n.id === id)!, patch),
  },
}));
vi.mock('@/app/actions', () => ({
  tagColors: [{ value: 'blue' }],
  createTag: async (name: string) => ({ id: `t-${name}`, name, color: 'blue' }),
  createNote: async (patch: Partial<Note>) => {
    const note = { id: `new${db.notes.length}`, title: '', content: '', folder: null, tags: [], starred: false, createdAt: 0, updatedAt: 0, ...patch } as Note;
    db.notes.push(note);
    return note;
  },
}));
vi.mock('./replace', () => ({ planReplacement: vi.fn() }));
vi.mock('./notes', () => ({
  noteMarkdown: (n: Note) => `Text von ${n.id}`,
  markdownNodes: async () => [],
  appendNodes: async (n: Note) => void db.appended.push(n.id),
}));
vi.mock('@/app/folderActions', () => ({
  keepFolder: async () => {},
  moveNoteToFolder: async (id: string, folder: string | null) => void Object.assign(db.notes.find((n) => n.id === id)!, { folder }),
}));
vi.mock('@/hooks/useNote', () => ({ applyOutsidePatch: () => {} }));
vi.mock('@/hooks/useNotes', () => ({ notifyNotesChanged: () => {} }));
vi.mock('@/app/draftNotes', () => ({ touchDraft: () => {} }));
vi.mock('./vaultKey', () => ({ currentVaultKey: () => 'app:test' }));

const { handleMcp } = await import('./mcp');
const { getConfig, setConfig } = await import('./config');
const { sharedIds } = await import('./scope');

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = JSON.parse(await handleMcp(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })));
  const { text, isError } = res.result.content[0] ? { text: res.result.content[0].text, isError: res.result.isError } : { text: '', isError: true };
  return { isError: !!isError, text, data: isError ? text : JSON.parse(text) };
}

const SLIDES = [
  { title: 'Quartal Q3', subtitle: 'Review' },
  { title: 'Ergebnisse', body: '- Umsatz **+12 %**\n- Neue *Kunden*\n\n1. eins\n2. zwei', notes: 'Kurz halten', transition: 'push' },
  { layout: 'quote', quote: 'Gut ist gut genug', author: 'Jemand', shapes: [{ shape: 'ellipse', x: 100, y: 100, w: 200, h: 200, color: 'c2', text: 'Hi' }] },
];

async function makeDeck(extra: Record<string, unknown> = {}) {
  const made = await call('create_presentation', { title: 'Deck', slides: SLIDES, ...extra });
  expect(made.isError).toBe(false);
  return made.data.id as string;
}

beforeEach(() => {
  db.notes = [{ id: 'schule', title: 'schule', content: '', folder: null, parentId: null, tags: [], starred: false, createdAt: 0, updatedAt: 0 } as Note, { id: 'privat', title: 'privat', content: '', folder: null, parentId: null, tags: [], starred: false, createdAt: 0, updatedAt: 0 } as Note];
  db.tags = [];
  db.appended = [];
  setConfig({ mcpWrite: true, mcpScope: { mode: 'all', notes: {}, daily: false } });
});

describe('create_presentation', () => {
  it('legt eine gültige Präsentation mit Aufzählung, Notizen und Formen an', async () => {
    const id = await makeDeck({ theme: 'dunkel', aspect: '4:3' });
    const note = db.notes.find((n) => n.id === id)!;
    expect(isPresentationContent(note.content)).toBe(true);
    const deck = deckFromContent(note.content)!;
    expect(deck.theme).toBe('dunkel');
    expect(deck.aspect).toBe('4:3');
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides[0].data.layout).toBe('title');
    expect(deck.slides[1].data.layout).toBe('titleContent');
    expect(deck.slides[1].data.notes).toBe('Kurz halten');
    expect(deck.slides[1].data.transition.type).toBe('push');
    const body = deck.slides[1].data.elements.find((e) => e.type === 'text' && e.role === 'body');
    const kinds = ((body as { doc: { content: { type: string }[] } }).doc.content).map((b) => b.type);
    expect(kinds).toEqual(['bulletList', 'orderedList']);
    expect(JSON.stringify(body)).toContain('"bold"');
    expect(deck.slides[2].data.elements.some((e) => e.type === 'shape')).toBe(true);
  });

  it('prüft Eingaben', async () => {
    expect((await call('create_presentation', { title: 'x', slides: [] })).isError).toBe(true);
    expect((await call('create_presentation', { title: 'x', slides: [{ layout: 'nope' }] })).isError).toBe(true);
    expect((await call('create_presentation', { title: 'x', theme: 'bunt', slides: [{}] })).isError).toBe(true);
    const field = await call('create_presentation', { title: 'x', slides: [{ subtitle: 'a' }, { layout: 'titleOnly', body: 'nein' }] });
    expect(field.isError).toBe(true);
    expect(field.text).toContain('Folie 2');
    expect((await call('create_presentation', { title: 'x', slides: [{ layout: 'imageText', image_url: 'http://x.de/a.png' }] })).isError).toBe(true);
    const img = await call('create_presentation', { title: 'x', slides: [{ layout: 'imageText', title: 'T', image_url: 'https://x.de/a.png' }] });
    expect(img.isError).toBe(false);
    expect(JSON.stringify(deckFromContent(db.notes.find((n) => n.id === img.data.id)!.content))).toContain('https://x.de/a.png');
  });

  it('gibt bei ausgewählten Dokumenten die neue Präsentation frei, verborgenes Elternteil schlägt fehl', async () => {
    setConfig({ mcpScope: { mode: 'selected', notes: { 'app:test': ['schule'] }, daily: false } });
    const id = await makeDeck();
    expect(sharedIds(getConfig().mcpScope, 'app:test')).toContain(id);
    const before = db.notes.length;
    expect((await call('create_presentation', { title: 'x', slides: [{}], parent_id: 'privat' })).isError).toBe(true);
    expect(db.notes.length).toBe(before);
  });
});

describe('read_presentation und update_presentation', () => {
  it('liest strukturiert', async () => {
    const id = await makeDeck();
    const r = (await call('read_presentation', { id })).data;
    expect(r.slideCount).toBe(3);
    expect(r.slides[0].fields).toMatchObject({ title: 'Quartal Q3', subtitle: 'Review' });
    expect(r.slides[1].index).toBe(1);
    expect(r.slides[1].notes).toBe('Kurz halten');
    expect(r.slides[2].fields.quote).toBe('Gut ist gut genug');
    expect(r.slides[2].elements.some((e: { type: string }) => e.type === 'shape')).toBe(true);
    expect((await call('read_presentation', { id: 'schule' })).isError).toBe(true);
  });

  it('wendet Operationen an', async () => {
    const id = await makeDeck();
    const res = await call('update_presentation', {
      id,
      operations: [
        { op: 'update_slide', index: 1, title: 'Neu', notes: 'N2' },
        { op: 'add_slide', at: 1, title: 'Eingeschoben', body: 'Text' },
        { op: 'move_slide', from: 3, to: 0 },
        { op: 'set_theme', theme: 'papier' },
        { op: 'delete_slide', index: 1 },
      ],
    });
    expect(res.isError).toBe(false);
    const deck = deckFromContent(db.notes.find((n) => n.id === id)!.content)!;
    expect(deck.theme).toBe('papier');
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides[0].data.layout).toBe('quote');
    expect(richText((deck.slides[2].data.elements.find((e) => e.type === 'text' && e.role === 'title') as unknown as { doc: never }).doc)).toBe('Neu');
    expect(deck.slides[2].data.notes).toBe('N2');
  });

  it('wechselt das Layout und behält Texte', async () => {
    const id = await makeDeck();
    await call('update_presentation', { id, operations: [{ op: 'update_slide', index: 0, layout: 'section' }] });
    const r = (await call('read_presentation', { id })).data;
    expect(r.slides[0].layout).toBe('section');
    expect(r.slides[0].fields.title).toBe('Quartal Q3');
  });

  it('verliert beim Wechsel auf ein Layout ohne Textfelder keinen Text', async () => {
    const id = await makeDeck();
    await call('update_presentation', { id, operations: [{ op: 'update_slide', index: 1, layout: 'blank' }] });
    expect(db.notes.find((n) => n.id === id)!.content).toContain('Umsatz');
  });

  it('speichert bei einem Fehler nichts und behält mindestens eine Folie', async () => {
    const id = await makeDeck();
    const before = db.notes.find((n) => n.id === id)!.content;
    expect((await call('update_presentation', { id, operations: [{ op: 'update_slide', index: 0, title: 'X' }, { op: 'delete_slide', index: 9 }] })).isError).toBe(true);
    expect(db.notes.find((n) => n.id === id)!.content).toBe(before);
    const one = await call('create_presentation', { title: 'e', slides: [{}] });
    expect((await call('update_presentation', { id: one.data.id, operations: [{ op: 'delete_slide', index: 0 }] })).isError).toBe(true);
  });

  it('ist nur für Präsentationen und nur im Freigabebereich', async () => {
    const id = await makeDeck();
    expect((await call('update_presentation', { id: 'schule', operations: [{ op: 'set_theme', theme: 'hell' }] })).isError).toBe(true);
    setConfig({ mcpScope: { mode: 'selected', notes: { 'app:test': ['schule'] }, daily: false } });
    expect((await call('read_presentation', { id })).isError).toBe(true);
    expect((await call('update_presentation', { id, operations: [{ op: 'set_theme', theme: 'hell' }] })).isError).toBe(true);
  });

  it('verlangt die Schreibberechtigung', async () => {
    const id = await makeDeck();
    setConfig({ mcpWrite: false });
    expect((await call('update_presentation', { id, operations: [{ op: 'set_theme', theme: 'hell' }] })).isError).toBe(true);
    expect((await call('read_presentation', { id })).isError).toBe(false);
  });
});

describe('append_to_note', () => {
  it('lehnt Präsentationen ab und verweist auf update_presentation', async () => {
    const id = await makeDeck();
    const r = await call('append_to_note', { id, markdown: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('update_presentation');
    expect(db.appended).toEqual([]);
    expect((await call('append_to_note', { id: 'schule', markdown: 'x' })).isError).toBe(false);
  });
});
