import { beforeEach, describe, expect, it, vi } from 'vitest';

const openExternal = vi.fn(async (_url: string) => undefined);
vi.mock('@/platform', () => ({ isTauri: true }));
vi.mock('@/platform/openExternal', () => ({ openExternal: (u: string) => openExternal(u) }));
const api = vi.fn(async () => ({ url: 'https://polar.example/checkout/abc' }));
vi.mock('./client', () => ({ api: (...a: unknown[]) => (api as (...x: unknown[]) => unknown)(...a) }));
const assign = vi.fn();
vi.stubGlobal('location', { assign, search: '' });

import { openBillingPage } from './billing';

beforeEach(() => vi.clearAllMocks());

describe('Zahlung in der App', () => {
  it('Checkout und Kundenportal öffnen im System-Browser, nicht im Webview', async () => {
    await openBillingPage('checkout', 'yearly');
    await openBillingPage('portal');
    expect(openExternal).toHaveBeenNthCalledWith(1, 'https://polar.example/checkout/abc');
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(assign).not.toHaveBeenCalled();
  });
});
