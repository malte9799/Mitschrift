import { describe, expect, it } from 'vitest';
import type { Note, Tag } from '@/storage';
import { DEFAULT_SCOPE, normalizeScope, visibleNotes, withShared, type McpScope } from './scope';

const note = (id: string, parentId: string | null = null, tags: string[] = []): Note => ({
  id,
  title: id,
  content: '',
  folder: null,
  parentId,
  tags,
  starred: false,
  createdAt: 0,
  updatedAt: 0,
});

const tags: Tag[] = [{ id: 't-daily', name: 'Tagesnotiz', color: 'teal' } as Tag, { id: 't-x', name: 'Schule', color: 'blue' } as Tag];
const notes = [note('a'), note('a1', 'a'), note('a1x', 'a1'), note('b'), note('d', null, ['t-daily']), note('loop1', 'loop2'), note('loop2', 'loop1')];
const ids = (scope: McpScope, vault = 'app:x') => visibleNotes(notes, tags, scope, vault).map((n) => n.id);
const selected = (shared: string[], daily = false, vault = 'app:x'): McpScope => withShared({ mode: 'selected', notes: {}, daily }, vault, shared);

describe('MCP-Freigabe', () => {
  it('„Alle Dokumente“ zeigt alles', () => {
    expect(ids(DEFAULT_SCOPE)).toEqual(notes.map((n) => n.id));
  });

  it('leere Auswahl zeigt nichts', () => {
    expect(ids(selected([]))).toEqual([]);
  });

  it('eine freigegebene Notiz gibt ihre Unterseiten mit frei, aber nicht die Eltern', () => {
    expect(ids(selected(['a1']))).toEqual(['a1', 'a1x']);
    expect(ids(selected(['a']))).toEqual(['a', 'a1', 'a1x']);
  });

  it('Tagesnotizen nur, wenn eingeschaltet', () => {
    expect(ids(selected(['b']))).toEqual(['b']);
    expect(ids(selected(['b'], true))).toEqual(['b', 'd']);
  });

  it('Auswahl gilt nur im eigenen Vault', () => {
    expect(ids(selected(['a'], false, 'folder:/anders'))).toEqual([]);
  });

  it('Schleifen in parentId hängen nicht', () => {
    expect(ids(selected(['b']))).not.toContain('loop1');
    expect(ids(selected(['loop1']))).toEqual(['loop1', 'loop2']);
  });

  it('alte Einstellungen ohne Freigabe bleiben bei „alle“', () => {
    expect(normalizeScope(undefined)).toEqual(DEFAULT_SCOPE);
    expect(normalizeScope({ mode: 'selected', notes: { v: ['a', 3] } })).toEqual({ mode: 'selected', notes: { v: ['a'] }, daily: false });
  });
});
