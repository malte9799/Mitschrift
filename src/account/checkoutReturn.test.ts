import { describe, expect, it } from 'vitest';
import { takeCheckoutReturn } from './checkoutReturn';

describe('Rückkehr vom Checkout', () => {
  it('erkennt ?abo=ok und entfernt nur diesen Parameter', () => {
    expect(takeCheckoutReturn('?x=1&abo=ok')).toEqual({ found: true, rest: '?x=1' });
    expect(takeCheckoutReturn('?abo=ok')).toEqual({ found: true, rest: '' });
  });
  it('ohne oder mit anderem Wert: nichts', () => {
    expect(takeCheckoutReturn('?x=1')).toEqual({ found: false, rest: '?x=1' });
    expect(takeCheckoutReturn('?abo=nein').found).toBe(false);
    expect(takeCheckoutReturn('').found).toBe(false);
  });
});
