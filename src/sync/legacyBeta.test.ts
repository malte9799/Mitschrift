import { describe, expect, it, vi } from 'vitest';
import { cleanupLegacyBeta, stripBetaParam } from './legacyBeta';

describe('Rest des früheren Sync-Schalters', () => {
  it('entfernt ?beta=… aus der Adresse, andere Parameter bleiben', () => {
    expect(stripBetaParam('?beta=sync')).toBe('');
    expect(stripBetaParam('?beta=off')).toBe('');
    expect(stripBetaParam('?a=1&beta=sync&b=2')).toBe('?a=1&b=2');
    expect(stripBetaParam('?x=1')).toBeNull();
    expect(stripBetaParam('')).toBeNull();
  });

  it('räumt beim Start Adresse und gespeicherten Schalter auf', () => {
    const removeItem = vi.fn();
    const replace = vi.fn();
    cleanupLegacyBeta({ search: '?beta=sync&x=1', hash: '#a', pathname: '/n/1' }, { removeItem }, replace);
    expect(replace).toHaveBeenCalledWith('/n/1?x=1#a');
    expect(removeItem).toHaveBeenCalledWith('mitschrift:beta-sync');
  });

  it('ohne Parameter bleibt die Adresse unberührt; gesperrter Speicher stört nicht', () => {
    const replace = vi.fn();
    expect(() => cleanupLegacyBeta({ search: '', hash: '', pathname: '/' }, { removeItem: () => { throw new Error('gesperrt'); } }, replace)).not.toThrow();
    expect(replace).not.toHaveBeenCalled();
    expect(() => cleanupLegacyBeta({ search: '', hash: '', pathname: '/' }, null, replace)).not.toThrow();
  });
});
