// Mac-App: Der Geräteschlüssel zieht aus der Datenbank (Schlüsselbund) in die geschützte Datei um.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const file = new Map<string, string>();
const invoke = vi.fn();
const files = async (cmd: string, args: { name: string; value?: string }) => {
  if (cmd === 'secret_get') return file.get(args.name) ?? null;
  file.set(args.name, args.value!);
};
vi.mock('@tauri-apps/api/core', () => ({ invoke: (cmd: string, args: unknown) => invoke(cmd, args) }));
const platform = { isTauri: false };
vi.mock('@/platform', () => ({
  get isTauri() {
    return platform.isTauri;
  },
}));
vi.stubGlobal('navigator', { platform: 'MacIntel', maxTouchPoints: 0 });

const amk = new Uint8Array([1, 2, 3, 4]);
const ring = { current: 1, secrets: { 1: 'abc' } };

/** Wie ein Neustart der App: Modul neu laden, Datenbank bleibt. */
async function start(isTauri: boolean) {
  platform.isTauri = isTauri;
  vi.resetModules();
  return import('./keystore');
}
const storedDeviceKey = async () => (await openDB('mitschrift-keys', 1)).get('kv', 'deviceKey');

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  file.clear();
  invoke.mockReset().mockImplementation(files);
});

describe('Geräteschlüssel in der Mac-App', () => {
  it('zieht alte Einträge um und entfernt den gespeicherten CryptoKey', async () => {
    const before = await start(false);
    await before.saveAmk('u', amk);
    await before.saveRing('u', 's', ring);

    const app = await start(true);
    expect(await app.loadAmk('u')).toEqual(amk);
    expect(await storedDeviceKey()).toBeUndefined();
    const again = await start(true);
    expect(await again.loadRing('u', 's')).toEqual(ring);
  });

  it('lässt alles beim Alten, wenn die Datei nicht geschrieben werden kann', async () => {
    const before = await start(false);
    await before.saveAmk('u', amk);

    invoke.mockRejectedValue(new Error('voll'));
    const app = await start(true);
    await expect(app.loadAmk('u')).rejects.toThrow(app.KeystoreUnavailableError);
    expect(await storedDeviceKey()).toBeDefined();

    invoke.mockImplementation(files);
    expect(await app.loadAmk('u')).toEqual(amk);
  });

  it('legt auf einem neuen Gerät nur den Schlüssel in der Datei an', async () => {
    const app = await start(true);
    await app.saveAmk('u', amk);
    expect(await storedDeviceKey()).toBeUndefined();
    expect(file.has('device-key')).toBe(true);
    expect(await app.loadAmk('u')).toEqual(amk);
  });

  it('ein kaputter Eintrag sperrt den Umzug nicht', async () => {
    const before = await start(false);
    await before.saveAmk('u', amk);
    await (await openDB('mitschrift-keys', 1)).put('kv', 'kaputt', 'amk:u');

    const app = await start(true);
    expect(await app.loadAmk('u')).toBeNull();
    await app.saveAmk('u', amk);
    expect(await app.loadAmk('u')).toEqual(amk);
  });
});
