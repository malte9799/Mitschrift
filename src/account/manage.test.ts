import { describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ api: vi.fn() }));
import { formatBytes, spaceLabel } from './manage';

describe('Konto-Verwaltung: Anzeige', () => {
  it('Speicher in Bytes, KB, MB (Dezimalkomma)', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1000)).toBe('1 KB');
    expect(formatBytes(12_345)).toBe('12,3 KB');
    expect(formatBytes(3_400_000)).toBe('3,4 MB');
    expect(formatBytes(250_000_000)).toBe('250 MB');
    expect(formatBytes(10_000_000_000)).toBe('10 GB');
  });

  it('Bereiche heißen nach den ersten Zeichen der ID', () => {
    expect(spaceLabel('A1B2C3D4E5F6G7H8I9J0K1')).toBe('Bereich A1B2C3');
  });
});
