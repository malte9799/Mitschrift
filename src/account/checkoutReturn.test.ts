import { describe, expect, it } from 'vitest';
import { takeCheckoutReturn } from './checkoutReturn';

describe('Rückkehr vom Checkout', () => {
  it('erkennt ?abo=ok und entfernt nur diesen Parameter', () => {
    expect(takeCheckoutReturn('?beta=sync&abo=ok')).toEqual({ found: true, rest: '?beta=sync' });
    expect(takeCheckoutReturn('?abo=ok')).toEqual({ found: true, rest: '' });
  });
  it('ohne oder mit anderem Wert: nichts', () => {
    expect(takeCheckoutReturn('?beta=sync')).toEqual({ found: false, rest: '?beta=sync' });
    expect(takeCheckoutReturn('?abo=nein').found).toBe(false);
    expect(takeCheckoutReturn('').found).toBe(false);
  });
});
