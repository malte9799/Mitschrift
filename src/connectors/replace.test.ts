// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { PMNode } from '@/export/model';
import { blocksToMarkdown } from '@/export/text';

vi.mock('@/storage', () => ({ storage: {} }));
vi.mock('@/hooks/useNotes', () => ({ notifyNotesChanged: () => {} }));
vi.mock('@/app/activeNote', () => ({ getActiveNote: () => null }));

const { markdownNodes } = await import('./notes');
const { planReplacement } = await import('./replace');

const DOC = `## Versionen

| Version | Datum |
| --- | --- |
| 1.5.0 | 29.12.2026 |

- **fett** bleibt
- zweiter Punkt

Siehe [hier](https://example.com) und [[Releases]].`;

async function apply(blocks: PMNode[], oldText: string, newText: string) {
  const { from, to, nodes } = await planReplacement(blocks, oldText, newText);
  return [...blocks.slice(0, from), ...nodes, ...blocks.slice(to)];
}

describe('planReplacement', () => {
  it('tauscht reinen Text aus und behält Formatierung', async () => {
    const blocks = await markdownNodes(DOC);
    const out = await apply(blocks, '29.12.2026', '31.12.2026');
    expect(blocksToMarkdown(out)).toBe(blocksToMarkdown(blocks).replace('29.12.2026', '31.12.2026'));
  });

  it('behält Gestaltung außerhalb von Markdown beim reinen Textersatz', async () => {
    const blocks: PMNode[] = [{ type: 'paragraph', content: [{ type: 'text', text: 'alt', marks: [{ type: 'textStyle', attrs: { color: 'red' } }] }] }];
    const [p] = await apply(blocks, 'alt', 'neu');
    expect(p.content?.[0]).toEqual({ type: 'text', text: 'neu', marks: blocks[0].content![0].marks });
  });

  it('fügt eine Tabellenzeile über Markdown ein', async () => {
    const blocks = await markdownNodes(DOC);
    const row = blocksToMarkdown(blocks).split('\n').find((l) => l.includes('1.5.0'))!;
    const out = blocksToMarkdown(await apply(blocks, row, `${row}\n${row.replace('1.5.0', '1.5.1')}`));
    expect(out).toContain('1.5.1');
    expect(out).toContain('1.5.0');
    expect(out).toContain('## Versionen');
  });

  it('ergänzt eine Zeile auch in einer Tabelle aus dem Editor (Zeilen ohne `attrs`)', async () => {
    const blocks = (await markdownNodes(DOC)).map((b) => (b.type === 'table' ? { ...b, content: b.content!.map(({ attrs: _, ...row }) => row) } : b));
    const out = await apply(blocks, '| 1.5.0 | 29.12.2026 |', '| 1.5.0 | 29.12.2026 |\n| 1.5.1 | 31.12.2026 |');
    expect(blocksToMarkdown(out)).toContain('| 1.5.1 | 31.12.2026 |');
  });

  it('ergänzt einen Listenpunkt trotz Fett über Code hinweg', async () => {
    const bold = [{ type: 'bold' }];
    const text = (t: string, marks?: { type: string }[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
    const item = (content: PMNode[]): PMNode => ({ type: 'listItem', content: [{ type: 'paragraph', content }] });
    const blocks: PMNode[] = [{ type: 'bulletList', content: [item([text('erster')]), item([text('Merge auf ', bold), text('main', [{ type: 'code' }]), text(' startet.', bold)])] }];
    const out = await apply(blocks, '- erster', '- erster\n- neu');
    expect(blocksToMarkdown(out)).toContain('- neu');
    expect(blocksToMarkdown(out)).toContain('startet.');
  });

  it('löscht mit leerem new_text', async () => {
    const out = await apply(await markdownNodes(DOC), '- zweiter Punkt', '');
    expect(blocksToMarkdown(out)).not.toContain('zweiter');
  });

  it('lehnt Fehlendes und Mehrdeutiges ab', async () => {
    const blocks = await markdownNodes(DOC);
    await expect(planReplacement(blocks, 'gibt es nicht', 'x')).rejects.toThrow('nicht vor');
    await expect(planReplacement(blocks, 'e', 'x')).rejects.toThrow('mal vor');
  });

  it('ändert nichts, wenn Gestaltung verloren ginge', async () => {
    const blocks: PMNode[] = [{ type: 'paragraph', content: [{ type: 'text', text: 'rot', marks: [{ type: 'textStyle', attrs: { color: 'red' } }] }] }];
    await expect(planReplacement(blocks, 'rot', '**neu**')).rejects.toThrow('Gestaltung');
  });
});
