import { describe, expect, it } from 'vitest';
import { closeLogin, loginState, openLogin } from './loginStore';

describe('loginStore', () => {
  it('liefert ohne Änderung dasselbe Objekt (sonst Endlos-Render in useSyncExternalStore)', () => {
    expect(loginState()).toBe(loginState());
    openLogin('Zum Beitreten anmelden');
    const a = loginState();
    expect(a).toEqual({ open: true, reason: 'Zum Beitreten anmelden' });
    expect(loginState()).toBe(a);
    closeLogin();
    expect(loginState()).toEqual({ open: false, reason: null });
    expect(loginState()).toBe(loginState());
  });
});
