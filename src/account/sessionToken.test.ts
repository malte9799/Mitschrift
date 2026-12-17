import { beforeEach, describe, expect, it, vi } from 'vitest';

// App-Umgebung mit Schlüsselbund (Rust-Befehle `secret_get`/`secret_set`) und localStorage als Dateien im Speicher.
const keychain = new Map<string, string>();
const invoke = vi.fn(async (cmd: string, args: { name: string; value?: string }) => {
  if (cmd === 'secret_get') return keychain.get(args.name) ?? null;
  if (cmd === 'secret_set') {
    if (args.value) keychain.set(args.name, args.value);
    else keychain.delete(args.name);
    return;
  }
  throw new Error(cmd);
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (c: string, a: { name: string; value?: string }) => invoke(c, a) }));
vi.mock('@/platform', () => ({ isTauri: true }));

const ls = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) });

import { KEYCHAIN_NAME, LEGACY_KEY, clearToken, getToken, reloadTokenForTests, storeToken } from './sessionToken';

beforeEach(async () => {
  keychain.clear();
  ls.clear();
  invoke.mockClear();
  await reloadTokenForTests();
});

describe('Sitzungs-Token im Schlüsselbund', () => {
  it('Altbestand aus localStorage wandert einmal in den Schlüsselbund und wird dort gelöscht', async () => {
    ls.set(LEGACY_KEY, 'alt-token');
    await reloadTokenForTests();
    expect(getToken()).toBe('alt-token');
    expect(keychain.get(KEYCHAIN_NAME)).toBe('alt-token');
    expect(ls.has(LEGACY_KEY)).toBe(false);
  });

  it('der Schlüsselbund gewinnt, localStorage wird trotzdem aufgeräumt', async () => {
    keychain.set(KEYCHAIN_NAME, 'neu');
    ls.set(LEGACY_KEY, 'alt');
    await reloadTokenForTests();
    expect(getToken()).toBe('neu');
    expect(ls.has(LEGACY_KEY)).toBe(false);
  });

  it('speichern legt es im Schlüsselbund ab, nie in localStorage', async () => {
    await storeToken('t1');
    expect(getToken()).toBe('t1');
    expect(keychain.get(KEYCHAIN_NAME)).toBe('t1');
    expect(ls.size).toBe(0);
  });

  it('Abmelden/Konto löschen leert Speicher, Schlüsselbund und Altbestand', async () => {
    await storeToken('t1');
    ls.set(LEGACY_KEY, 'x');
    await clearToken();
    expect(getToken()).toBeNull();
    expect(keychain.has(KEYCHAIN_NAME)).toBe(false);
    expect(ls.has(LEGACY_KEY)).toBe(false);
  });

  it('Schlüsselbund nicht erreichbar: kein Absturz, App startet ohne Token', async () => {
    invoke.mockRejectedValue(new Error('kein Keychain'));
    await expect(reloadTokenForTests()).resolves.toBeUndefined();
    expect(getToken()).toBeNull();
    await expect(storeToken('t')).resolves.toBeUndefined();
    expect(getToken()).toBe('t');
  });
});
