import 'fake-indexeddb/auto';
import '@/test/browser';
import { describe, expect, it, vi } from 'vitest';
import { createIdbAdapter } from './idbAdapter';
import { subtreeOf, transferNote } from './transfer';

vi.mock('@/storage/vault/mirror', () => ({ buildMirror: async () => '' }));

let n = 0;
const vaultPair = () => ({ a: createIdbAdapter(`transfer-a-${n}`), b: createIdbAdapter(`transfer-b-${n++}`) });

async function fixture(a: ReturnType<typeof createIdbAdapter>) {
  const tag = await a.createTag('Mathe', 'blue');
  const fileId = await a.putFile(new Blob(['bild'], { type: 'image/png' }), { name: 'bild.png', mimeType: 'image/png' });
  const root = await a.createNote({ title: 'Fach', content: '{"type":"doc","content":[]}', tags: [tag.id] });
  const kid = await a.createNote({ title: 'Kapitel', parentId: root.id, content: JSON.stringify({ type: 'doc', content: [{ type: 'image', attrs: { fileId } }, { type: 'paragraph', content: [{ type: 'text', text: `siehe /n/${root.id}` }] }] }) });
  const grand = await a.createNote({ title: 'Abschnitt', parentId: kid.id, content: '' });
  const other = await a.createNote({ title: 'Andere', content: '' });
  return { tag, fileId, root, kid, grand, other };
}

describe('Transferieren zwischen zwei App-Speichern', () => {
  it('Kopieren: Notiz mit Unterseiten, Tags, Dateien und Verweisen kommt im Ziel an; die Quelle bleibt', async () => {
    const { a, b } = vaultPair();
    const f = await fixture(a);
    const r = await transferNote(a, b, f.root.id, 'copy');
    expect(r.notes).toBe(3);
    expect(r.files).toBe(1);
    const got = await b.listNotes();
    expect(got.map((x) => x.title).sort()).toEqual(['Abschnitt', 'Fach', 'Kapitel']);
    const root = got.find((x) => x.title === 'Fach')!;
    const kid = got.find((x) => x.title === 'Kapitel')!;
    const grand = got.find((x) => x.title === 'Abschnitt')!;
    expect(root.id).toBe(r.rootId);
    expect(root.id).not.toBe(f.root.id);
    expect(root.parentId ?? null).toBeNull();
    expect(kid.parentId).toBe(root.id);
    expect(grand.parentId).toBe(kid.id);
    // Tag über den Namen, Datei kopiert, Verweise umgeschrieben
    expect((await b.listTags()).map((t) => t.name)).toEqual(['Mathe']);
    expect(root.tags).toEqual([(await b.listTags())[0].id]);
    const files = await b.listFiles();
    expect(files).toHaveLength(1);
    expect(kid.content).toContain(files[0].id);
    expect(kid.content).not.toContain(f.fileId);
    expect(kid.content).toContain(`/n/${root.id}`);
    expect(kid.content).not.toContain(f.root.id);
    expect(await (await b.getFile(files[0].id))!.text()).toBe('bild');
    // Quelle unverändert
    expect((await a.listNotes()).length).toBe(4);
  });

  it('Verschieben: danach nur noch im Ziel; die Quelle landet im Papierkorb, die übrigen Notizen bleiben', async () => {
    const { a, b } = vaultPair();
    const f = await fixture(a);
    await b.createNote({ title: 'Schon da', content: '' });
    const tag = await b.createTag('mathe', 'red');
    const r = await transferNote(a, b, f.root.id, 'move');
    expect(r.notes).toBe(3);
    expect((await a.listNotes()).map((x) => x.title)).toEqual(['Andere']);
    expect((await a.listTrash()).map((x) => x.title).sort()).toEqual(['Abschnitt', 'Fach', 'Kapitel']);
    const got = await b.listNotes();
    expect(got.map((x) => x.title).sort()).toEqual(['Abschnitt', 'Fach', 'Kapitel', 'Schon da']);
    // vorhandener Tag (Name ohne Beachtung der Schreibweise) wird wiederverwendet
    expect((await b.listTags()).length).toBe(1);
    expect(got.find((x) => x.title === 'Fach')!.tags).toEqual([tag.id]);
  });

  it('eine Unterseite allein: sie wird im Ziel oberste Notiz, ihre Unterseiten kommen mit', async () => {
    const { a, b } = vaultPair();
    const f = await fixture(a);
    const r = await transferNote(a, b, f.kid.id, 'copy');
    expect(r.notes).toBe(2);
    const got = await b.listNotes();
    expect(got.find((x) => x.title === 'Kapitel')!.parentId ?? null).toBeNull();
    expect(got.find((x) => x.title === 'Abschnitt')!.parentId).toBe(r.rootId);
  });

  it('subtreeOf: Zyklen und fehlende Wurzel', () => {
    const mk = (id: string, parentId: string | null) => ({ id, parentId, title: id, content: '', folder: null, tags: [], starred: false, createdAt: 0, updatedAt: 0 });
    expect(subtreeOf([mk('a', 'b'), mk('b', 'a')], 'a').map((n) => n.id)).toEqual(['a', 'b']);
    expect(subtreeOf([mk('a', null)], 'x')).toEqual([]);
  });

  it('Erstellungsdatum und Ordner kommen mit', async () => {
    const { a, b } = vaultPair();
    const n = await a.createNote({ title: 'Alt', content: '', folder: 'Schule' });
    await a.putSynced!(n.id, { createdAt: 12345 });
    const r = await transferNote(a, b, n.id, 'copy');
    const got = await b.getNote(r.rootId);
    expect(got?.createdAt).toBe(12345);
    expect(got?.folder).toBe('Schule');
  });

  it('Scheitert das Kopieren mittendrin: im Ziel bleibt nichts zurück, die Quelle ist unberührt (auch bei „Verschieben“)', async () => {
    const { a, b } = vaultPair();
    const f = await fixture(a);
    await b.createNote({ title: 'Schon da', content: '' });
    const real = b.createNote.bind(b);
    let calls = 0;
    b.createNote = async (init) => {
      if (++calls === 3) throw new Error('Platte voll');
      return real(init);
    };
    await expect(transferNote(a, b, f.root.id, 'move')).rejects.toThrow('Platte voll');
    expect((await b.listNotes()).map((x) => x.title)).toEqual(['Schon da']);
    expect(await b.listTrash()).toEqual([]);
    expect((await a.listNotes()).length).toBe(4); // Quelle: nichts gelöscht
    expect(await a.listTrash()).toEqual([]);
  });
});
