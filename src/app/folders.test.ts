import 'fake-indexeddb/auto';
import '@/test/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveStorage, setSyncHooks, storage, type Note } from '@/storage';
import { openFolderAdapter } from '@/storage/vault/folderAdapter';
import { memoryFs, newMemoryFolder } from '@/storage/vault/memoryFs';
import { createIdbAdapter } from '@/storage/idbAdapter';
import { compileQuery } from '@/search/query';
import { allFolders, cleanFolderName, folderHref, folderOf } from './folders';
import { createFolder, deleteFolder, keepFolder, moveFolder, moveNoteToFolder, updateFolder } from './folderActions';
import { deleteNote, moveNote } from './actions';

vi.mock('@/ui/Dialog', () => ({ confirmDialog: async () => true, alertDialog: async () => undefined }));

const mk = (id: string, folder: string | null = null, parentId: string | null = null): Note => ({ id, title: id, content: '', folder, parentId, tags: [], starred: false, createdAt: 0, updatedAt: 0 });

describe('Ordner-Pfade', () => {
  it('Unterseiten erben den Ordner ihrer obersten Notiz, Schleifen hängen nicht', () => {
    const notes = [mk('c', null, 'b'), mk('b', 'Alt', 'a'), mk('a', 'Schule/Mathe'), mk('x', null, 'y'), mk('y', null, 'x')];
    expect(folderOf(notes[0], notes)).toBe('Schule/Mathe');
    expect(folderOf(notes[1], notes)).toBe('Schule/Mathe');
    expect(folderOf(notes[3], notes)).toBeNull();
    expect(allFolders(notes, ['Privat', 'Schule/Bio'])).toEqual(['Privat', 'Schule', 'Schule/Bio', 'Schule/Mathe']);
    expect(cleanFolderName('  Mathe / "Bio" ')).toBe('Mathe-Bio');
  });

  it('Suche: ordner: teilweise, genau mit Unterordnern, ohne', () => {
    const notes = [mk('a', 'Schule/Mathe'), mk('b', 'Schulexkurs'), mk('c')];
    const hit = (q: string) => notes.filter(compileQuery(q, { tags: [], properties: [] }).test).map((n) => n.id);
    expect(hit('ordner:mathe')).toEqual(['a']);
    expect(hit(new URLSearchParams(folderHref('Schule').slice(2)).get('q')!)).toEqual(['a']);
    expect(hit('ordner:ohne')).toEqual(['c']);
  });
});

const adapters = {
  'App-Speicher': async () => createIdbAdapter(`t-${crypto.randomUUID()}`),
  'Ordner-Vault': () => openFolderAdapter(memoryFs()),
};

describe.each(Object.entries(adapters))('Ordner-Aktionen im %s', (_name, open) => {
  beforeEach(async () => setActiveStorage(await open()));
  const paths = async () => (await storage.listFolders()).map((f) => f.path).sort();

  it('umbenennen nimmt Inhalt und Aussehen mit, ohne das Bearbeitungsdatum zu ändern', async () => {
    await createFolder({ path: 'Schule', icon: 'Brain', color: 'blue', description: 'Alles' });
    await createFolder({ path: 'Schule/Mathe' });
    const n = await storage.createNote({ title: 'N', folder: 'Schule/Mathe' });
    expect(await createFolder({ path: 'schule' })).toBe(false);
    expect(await updateFolder('Schule', { path: 'Uni', icon: 'Brain', color: 'blue' })).toBe(true);
    expect((await storage.getNote(n.id))).toMatchObject({ folder: 'Uni/Mathe', updatedAt: n.updatedAt });
    expect(await storage.listFolders()).toEqual([{ path: 'Uni', icon: 'Brain', color: 'blue' }, { path: 'Uni/Mathe' }]);
    expect(await updateFolder('Uni', { path: 'Uni/Mathe/Uni' })).toBe(false);
    await moveFolder('Uni/Mathe', null);
    expect(await paths()).toEqual(['Mathe', 'Uni']);
  });

  it('löschen behält den Inhalt und rückt ihn eine Ebene nach oben', async () => {
    const a = await storage.createNote({ title: 'A', folder: 'S/M' });
    const b = await storage.createNote({ title: 'B', folder: 'S/M/X' });
    await createFolder({ path: 'S/Leer' });
    await deleteFolder('S/M');
    expect((await storage.getNote(a.id))!.folder).toBe('S');
    expect((await storage.getNote(b.id))!.folder).toBe('S/X');
    await deleteFolder('S');
    expect((await storage.getNote(a.id))!.folder).toBeNull();
    expect((await storage.getNote(b.id))!.folder).toBe('X');
    expect(await paths()).toContain('Leer');
  });

  it('leer gewordene Ordner bleiben, Unterseiten behalten beim Löschen und Herauslösen den Ordner', async () => {
    const root = await storage.createNote({ title: 'R', folder: 'Schule' });
    const kid = await storage.createNote({ title: 'K', parentId: root.id });
    const kid2 = await storage.createNote({ title: 'K2', parentId: root.id });
    await moveNote(kid.id, null, await storage.listNotes());
    expect(await storage.getNote(kid.id)).toMatchObject({ parentId: null, folder: 'Schule' });
    const seen: unknown[] = [];
    setSyncHooks({ afterCreate() {}, afterDelete() {}, afterRestore() {}, afterUpdate: (n, p) => void seen.push([n.id, p]) });
    await deleteNote(root.id);
    setSyncHooks(null);
    expect(await storage.getNote(kid2.id)).toMatchObject({ parentId: null, folder: 'Schule' });
    expect(seen).toEqual([[kid2.id, { parentId: null, folder: 'Schule' }]]);
    await moveNoteToFolder(kid.id, null);
    await moveNoteToFolder(kid2.id, null);
    expect(await paths()).toEqual(['Schule']);
  });

  it('steckt im Backup', async () => {
    await keepFolder('A/B');
    const dump = await storage.dumpAll();
    const other = createIdbAdapter(`t-${crypto.randomUUID()}`);
    await other.mergeAll(dump);
    expect((await other.listFolders()).map((f) => f.path)).toEqual(['A', 'A/B']);
  });
});

it('Ordner-Vault: Liste übersteht das erneute Öffnen', async () => {
  const folder = newMemoryFolder();
  await (await openFolderAdapter(memoryFs(folder))).saveFolders([{ path: 'Schule', icon: 'Brain' }]);
  expect(await (await openFolderAdapter(memoryFs(folder))).listFolders()).toEqual([{ path: 'Schule', icon: 'Brain' }]);
});
