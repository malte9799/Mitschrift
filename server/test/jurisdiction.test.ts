import { describe, expect, it } from 'vitest';
import { euNamespace } from '../src/jurisdiction';

interface Ns {
  name: string;
  jurisdiction(j: 'eu'): Ns;
}
const eu: Ns = { name: 'eu', jurisdiction: () => eu };
const plain: Ns = { name: 'plain', jurisdiction: () => eu };
const broken: Ns = {
  name: 'broken',
  jurisdiction() {
    throw new Error('Jurisdiction restrictions are not implemented in workerd.');
  },
};

describe('EU-Jurisdiktion der Durable Objects', () => {
  it('nimmt immer die EU-Jurisdiktion, wenn sie da ist (auch lokal)', () => {
    expect(euNamespace(plain, {})).toBe(eu);
    expect(euNamespace(plain, { ALLOW_LOCAL_ORIGINS: '1' })).toBe(eu);
  });

  it('Produktion: schlägt die Jurisdiktion fehl, wirft es – nie stillschweigend der normale Namespace', () => {
    expect(() => euNamespace(broken, {})).toThrow(/Jurisdiction/);
    expect(() => euNamespace(broken, { ALLOW_LOCAL_ORIGINS: '0' })).toThrow();
    expect(() => euNamespace(broken, { ALLOW_LOCAL_ORIGINS: undefined })).toThrow();
  });

  it('lokale Entwicklung (ALLOW_LOCAL_ORIGINS=1): workerd kennt keine Jurisdiktionen, dort gilt der normale Namespace', () => {
    expect(euNamespace(broken, { ALLOW_LOCAL_ORIGINS: '1' })).toBe(broken);
  });
});
