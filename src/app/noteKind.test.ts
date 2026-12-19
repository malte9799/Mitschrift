import { describe, expect, it } from 'vitest';
import { contentKind, NEW_KINDS, noteKind, noteSnippet } from './noteKind';

describe('Notizart', () => {
  it('erkennt jede neu angelegte Art am Inhalt', () => {
    for (const k of NEW_KINDS) expect(contentKind(k.content())).toBe(k.kind);
  });

  it('hält eine Textnotiz mit eingebettetem Block für Text', () => {
    for (const k of NEW_KINDS.filter((x) => x.kind !== 'text')) {
      const doc = JSON.parse(k.content());
      doc.content.unshift({ type: 'paragraph', content: [{ type: 'text', text: 'Davor' }] });
      expect(contentKind(JSON.stringify(doc))).toBe('text');
    }
  });

  it('merkt, wenn sich die Art ändert', () => {
    const ink = NEW_KINDS.find((k) => k.kind === 'ink')!.content();
    expect(noteKind({ id: 'n', updatedAt: 1, content: '' })).toBe('text');
    expect(noteKind({ id: 'n', updatedAt: 1, content: ink })).toBe('ink');
  });

  it('nennt bei Handschrift die Seitenzahl', () => {
    expect(noteSnippet({ id: 'i', updatedAt: 1, content: NEW_KINDS.find((k) => k.kind === 'ink')!.content() }, 80)).toBe('1 Seite Handschrift');
  });
});
