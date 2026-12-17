import { beforeEach, describe, expect, it, vi } from 'vitest';

const stopSync = vi.fn();
vi.mock('./index', () => ({ stopSync: () => stopSync() }));
const setBeta = vi.fn();
vi.mock('./beta', () => ({ setBeta: (on: boolean) => setBeta(on) }));

import { switchSync } from './betaSwitch';

beforeEach(() => vi.clearAllMocks());

describe('Sync-Schalter', () => {
  it('aus: Engine zuerst anhalten, dann speichern, dann neu laden', () => {
    const order: string[] = [];
    stopSync.mockImplementation(() => order.push('stop'));
    setBeta.mockImplementation(() => order.push('save'));
    switchSync(false, { reload: () => order.push('reload') });
    expect(order).toEqual(['stop', 'save', 'reload']);
    expect(setBeta).toHaveBeenCalledWith(false);
  });

  it('an: speichern und neu laden, Engine bleibt unberührt', () => {
    const reload = vi.fn();
    switchSync(true, { reload });
    expect(setBeta).toHaveBeenCalledWith(true);
    expect(stopSync).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });
});
