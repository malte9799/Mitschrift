import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

// Die Block-Bibliothek erwartet `window` (nur für Debug-Hilfen); Node hat keins.
(globalThis as { window?: unknown }).window ??= globalThis;
const { blockHtml } = await import('./html');
const { blocksToMarkdown } = await import('./text');
const { tableGrid, tableColumnShares } = await import('./model');

const cell = (text: string, attrs: Record<string, unknown> = {}, type = 'tableCell') => ({ type, attrs, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const row = (...content: ReturnType<typeof cell>[]) => ({ type: 'tableRow', content });
const merged = {
  type: 'table',
  content: [
    row(cell('Zeit', { colwidth: [100] }, 'tableHeader'), cell('Vormittag', { colspan: 2, colwidth: [100, 200] }, 'tableHeader')),
    row(cell('Mo', { rowspan: 2 }), cell('Mathe'), cell('Physik')),
    row(cell('Sport'), cell('Kunst')),
  ],
};

describe('Tabellen im Export', () => {
  it('Raster: verbundene Zellen verschieben nichts', () => {
    const texts = tableGrid(merged).map((r) => r.map((c) => c.content?.[0]?.content?.[0]?.text ?? ''));
    expect(texts).toEqual([['Zeit', 'Vormittag', ''], ['Mo', 'Mathe', 'Physik'], ['', 'Sport', 'Kunst']]);
  });

  it('Markdown: „Sport“ bleibt in der zweiten Spalte', () => {
    expect(blocksToMarkdown([merged])).toMatch(/\|\s+\| Sport \| Kunst \|/);
  });

  it('HTML: Spans und Spaltenbreiten', () => {
    const html = blockHtml(merged);
    expect(html).toContain('colspan="2"');
    expect(html).toContain('rowspan="2"');
    expect(html).toContain('<col style="width:50%">');
  });

  it('HTML: Zeilenhöhe', () => {
    const tall = { type: 'table', content: [{ ...row(cell('a')), attrs: { height: 120 } }] };
    expect(blockHtml(tall)).toContain('<tr style="height:120px">');
  });

  it('ohne vollständige Breiten kein colgroup', () => {
    expect(tableColumnShares({ type: 'table', content: [row(cell('a', { colwidth: [90] }), cell('b'))] })).toBeNull();
  });
});
