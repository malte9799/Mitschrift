import { beforeEach, describe, expect, it } from 'vitest';
import { applyBetaParam, betaEnabled, setBeta } from './beta';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

let s: ReturnType<typeof memory>;
beforeEach(() => {
  s = memory();
});

describe('Beta-Schalter', () => {
  it('ist ohne Eintrag aus, in der Entwicklung immer an', () => {
    expect(betaEnabled(s, false)).toBe(false);
    expect(betaEnabled(s, true)).toBe(true);
  });

  it('?beta=sync schaltet ein und entfernt den Parameter, andere Parameter bleiben', () => {
    expect(applyBetaParam('?beta=sync', s)).toBe('');
    expect(betaEnabled(s, false)).toBe(true);
    expect(applyBetaParam('?a=1&beta=sync&b=2', s)).toBe('?a=1&b=2');
  });

  it('?beta=off schaltet aus', () => {
    setBeta(true, s);
    expect(applyBetaParam('?beta=off', s)).toBe('');
    expect(betaEnabled(s, false)).toBe(false);
  });

  it('ohne Parameter oder mit unbekanntem Wert ändert sich nichts', () => {
    expect(applyBetaParam('?x=1', s)).toBeNull();
    setBeta(true, s);
    expect(applyBetaParam('?beta=quatsch', s)).toBe('');
    expect(betaEnabled(s, false)).toBe(true);
  });

  it('ohne Speicher: aus', () => {
    expect(betaEnabled(null, false)).toBe(false);
  });
});
