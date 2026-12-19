import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { inkNoteContent } from '@/blocks/ink/model';

// Die Block-Bibliothek erwartet `window` (nur für Debug-Hilfen); Node hat keins.
(globalThis as { window?: unknown }).window ??= globalThis;
const { blockHtml } = await import('./html');
const { inkPlaceholder } = await import('./model');
const { blocksToMarkdown } = await import('./text');

describe('Handschrift im Export', () => {
  const node = JSON.parse(inkNoteContent()).content[0];
  const two = { ...node, content: [node.content[0], node.content[0]] };

  it('Platzhalter nennt die Seitenzahl', () => {
    expect(inkPlaceholder(node)).toBe('Handschrift: 1 Seite');
    expect(inkPlaceholder(two)).toBe('Handschrift: 2 Seiten');
  });

  it('Markdown: Platzhalter statt Text', () => {
    expect(blocksToMarkdown([two])).toContain('_[Handschrift: 2 Seiten]_');
  });

  it('HTML: jede Seite als Bild', () => {
    const html = blockHtml(two);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html).toContain('data:image/svg+xml');
  });
});
