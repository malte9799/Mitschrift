import { beforeEach, describe, expect, it } from 'vitest';
import { applyBetaParam, betaEnabled, initBeta, setBeta } from './beta';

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

  it('ein-/ausschalten bleibt gespeichert', () => {
    setBeta(true, s);
    expect(betaEnabled(s, false)).toBe(true);
    setBeta(false, s);
    expect(betaEnabled(s, false)).toBe(false);
  });
});

describe('initBeta', () => {
  const urls: string[] = [];
  const replace = (u: string) => void urls.push(u);
  beforeEach(() => (urls.length = 0));

  it('?beta=sync schaltet ein und räumt die Adresse auf', () => {
    initBeta({ search: '?beta=sync&x=1', hash: '#a', pathname: '/n/1' }, s, replace);
    expect(betaEnabled(s, false)).toBe(true);
    expect(urls).toEqual(['/n/1?x=1#a']);
  });

  it('Einladungslink (#sync=) schaltet von selbst ein', () => {
    initBeta({ search: '', hash: '#sync=a.b.c', pathname: '/' }, s, replace);
    expect(betaEnabled(s, false)).toBe(true);
  });

  it('Kopplungsseite (/koppeln) schaltet von selbst ein', () => {
    initBeta({ search: '', hash: '#o=x', pathname: '/koppeln' }, s, replace);
    expect(betaEnabled(s, false)).toBe(true);
  });

  it('normale Adresse ändert nichts', () => {
    initBeta({ search: '', hash: '', pathname: '/' }, s, replace);
    expect(betaEnabled(s, false)).toBe(false);
    expect(urls).toEqual([]);
  });
});
