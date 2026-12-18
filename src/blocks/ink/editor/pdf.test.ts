import { describe, expect, it } from 'vitest';
import { buildPdf } from './pdf';

describe('PDF-Schreiber', () => {
  it('schreibt gültige Kopf-, Xref- und Endstruktur', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const out = buildPdf([{ w: 595, h: 842, jpeg, iw: 2, ih: 2 }, { w: 842, h: 595, jpeg, iw: 2, ih: 2 }], 'Größe');
    const text = new TextDecoder('latin1').decode(out);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Count 2');
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe('xref');
    // Jeder Xref-Eintrag zeigt auf „n 0 obj“.
    const entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)];
    expect(entries).toHaveLength(9);
    entries.forEach((m, i) => expect(text.slice(Number(m[1])).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
