import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import { formatRecoveryKey, generateAmk, generateRecoveryKey, parseRecoveryKey, unwrapAmk, wrapAmk } from '@/sync/keys';

// Server und Gerätespeicher sind ersetzt: ein Server, der den verpackten Konto-Schlüssel hält (wie `account_keys` in D1).
const USER = 'u1';
const AMK = generateAmk();
const OLD = generateRecoveryKey();
const server = { wrapped: '', puts: 0 };
const saved: Uint8Array[] = [];

vi.mock('@/sync/beta', () => ({ betaEnabled: () => true }));
vi.mock('./client', () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    api: vi.fn(async (method: string, path: string, body?: { wrappedAmkRecovery: string }) => {
      if (method === 'GET' && path === '/api/account/keys') return { publicKey: 'P', encPrivateKey: 'E', wrappedAmkRecovery: server.wrapped };
      if (method === 'PUT' && path === '/api/account/keys/recovery') {
        server.wrapped = body!.wrappedAmkRecovery;
        server.puts++;
        return { ok: true };
      }
      throw new Error(`unerwartet: ${method} ${path}`);
    }),
  };
});
vi.mock('./useSession', () => ({ currentUser: async () => ({ id: USER, name: '', email: 'a@example.com' }) }));
vi.mock('./keystore', () => ({
  loadAmk: async () => AMK,
  saveAmk: async (_u: string, amk: Uint8Array) => void saved.push(amk),
  setLastUser: async () => {},
  getLastUser: async () => USER,
  forgetUser: async () => {},
}));

import { regenerateRecoveryKey, unlockWithRecovery } from './keyState';

beforeEach(async () => {
  server.wrapped = toBase64Url(await wrapAmk(AMK, OLD, USER));
  server.puts = 0;
  saved.length = 0;
});

describe('Wiederherstellungsschlüssel neu erzeugen', () => {
  it('der alte Schlüssel entsperrt vorher, der neue Schlüssel erst nach dem Bestätigen', async () => {
    expect(await unlockWithRecovery(formatRecoveryKey(OLD))).toBe(true);
    const r = await regenerateRecoveryKey();
    // Noch nichts hochgeladen: der alte gilt weiter.
    expect(server.puts).toBe(0);
    expect(await unlockWithRecovery(formatRecoveryKey(OLD))).toBe(true);
    await r.commit();
    expect(server.puts).toBe(1);
    expect(await unlockWithRecovery(r.recovery)).toBe(true);
  });

  it('danach ist der alte Schlüssel ungültig, der neue entsperrt, und der Konto-Schlüssel ist derselbe', async () => {
    const r = await regenerateRecoveryKey();
    await r.commit();
    saved.length = 0;
    expect(await unlockWithRecovery(formatRecoveryKey(OLD))).toBe(false);
    expect(saved).toHaveLength(0);
    expect(await unlockWithRecovery(r.recovery)).toBe(true);
    expect(saved).toHaveLength(1);
    expect(Array.from(saved[0])).toEqual(Array.from(AMK));
    // Direkt nachgerechnet: der neue Schlüssel öffnet die Server-Zeile und liefert den unveränderten Konto-Schlüssel.
    const fresh = parseRecoveryKey(r.recovery)!;
    expect(Array.from(await unwrapAmk(fromBase64Url(server.wrapped), fresh, USER))).toEqual(Array.from(AMK));
    await expect(unwrapAmk(fromBase64Url(server.wrapped), OLD, USER)).rejects.toThrow();
  });

  it('jeder Aufruf erzeugt einen anderen Schlüssel; der neue Schlüssel ist ans Konto gebunden', async () => {
    const a = await regenerateRecoveryKey();
    const b = await regenerateRecoveryKey();
    expect(a.recovery).not.toBe(b.recovery);
    await a.commit();
    await expect(unwrapAmk(fromBase64Url(server.wrapped), parseRecoveryKey(a.recovery)!, 'anderes-konto')).rejects.toThrow();
  });
});
