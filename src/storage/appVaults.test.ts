import 'fake-indexeddb/auto';
import '@/test/browser';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_APP_VAULT,
  activeAppVaultId,
  activeDbName,
  createAppVault,
  dbNameFor,
  getAppVault,
  listAppVaults,
  removeAppVault,
  renameAppVault,
  resetAppVaultCache,
  setActiveAppVault,
} from './appVaults';
import { createIdbAdapter } from './idbAdapter';

beforeEach(() => {
  localStorage.clear();
  resetAppVaultCache();
});

const dbNames = async () => (await indexedDB.databases()).map((d) => d.name);

describe('App-Speicher-Vaults (je Vault eine eigene IndexedDB)', () => {
  it('der Standard-Vault behält seine Datenbank `mitschrift` und steht immer vorn', () => {
    expect(dbNameFor(DEFAULT_APP_VAULT)).toBe('mitschrift');
    expect(activeAppVaultId()).toBe(DEFAULT_APP_VAULT);
    expect(activeDbName()).toBe('mitschrift');
    expect(listAppVaults().map((v) => v.id)).toEqual([DEFAULT_APP_VAULT]);
    const b = createAppVault('Schule');
    expect(listAppVaults().map((v) => v.id)).toEqual([DEFAULT_APP_VAULT, b.id]);
  });

  it('Notizen liegen getrennt je Vault; der Standard-Vault sieht seine bestehenden Daten ohne Umzug', async () => {
    // „Bestand“: Notiz wird direkt in der Datenbank `mitschrift` abgelegt, wie vor dieser Version.
    const legacy = createIdbAdapter('mitschrift');
    const old = await legacy.createNote({ title: 'Alt' });
    const schule = createAppVault('Schule');
    const privat = createAppVault('Privat');
    const a = createIdbAdapter(dbNameFor(schule.id));
    const b = createIdbAdapter(dbNameFor(privat.id));
    await a.createNote({ title: 'Mathe' });
    await b.createNote({ title: 'Tagebuch' });
    expect((await a.listNotes()).map((n) => n.title)).toEqual(['Mathe']);
    expect((await b.listNotes()).map((n) => n.title)).toEqual(['Tagebuch']);
    // Zweite Verbindung auf den Standard-Vault (wie nach dem Neuladen): Bestand ist da, nichts von den anderen.
    const again = createIdbAdapter(dbNameFor(DEFAULT_APP_VAULT));
    expect((await again.listNotes()).map((n) => n.id)).toEqual([old.id]);
    expect(await dbNames()).toEqual(expect.arrayContaining(['mitschrift', `mitschrift-v-${schule.id}`, `mitschrift-v-${privat.id}`]));
  });

  it('wählen, umbenennen; der offene Vault bleibt nach dem Neuladen gewählt', () => {
    const v = createAppVault('  Schule   2025 ');
    expect(v.name).toBe('Schule 2025');
    setActiveAppVault(v.id);
    resetAppVaultCache(); // wie nach dem Neuladen
    expect(activeAppVaultId()).toBe(v.id);
    expect(activeDbName()).toBe(`mitschrift-v-${v.id}`);
    renameAppVault(v.id, 'Uni');
    resetAppVaultCache();
    expect(getAppVault(v.id)?.name).toBe('Uni');
    renameAppVault(DEFAULT_APP_VAULT, 'Mein Speicher');
    resetAppVaultCache();
    expect(listAppVaults()[0]).toMatchObject({ id: DEFAULT_APP_VAULT, name: 'Mein Speicher' });
    expect(() => renameAppVault(v.id, '   ')).toThrow();
    expect(() => setActiveAppVault('gibtsnicht')).toThrow();
  });

  it('Entfernen löscht die lokalen Daten dieses Vaults und nur dieses; Standard und offener Vault sind geschützt', async () => {
    const x = createAppVault('Weg');
    const y = createAppVault('Bleibt');
    await createIdbAdapter(dbNameFor(x.id)).createNote({ title: 'X' });
    await createIdbAdapter(dbNameFor(y.id)).createNote({ title: 'Y' });
    await expect(removeAppVault(DEFAULT_APP_VAULT)).rejects.toThrow();
    setActiveAppVault(y.id);
    await expect(removeAppVault(y.id)).rejects.toThrow();
    await removeAppVault(x.id);
    expect(getAppVault(x.id)).toBeUndefined();
    expect(await dbNames()).not.toContain(`mitschrift-v-${x.id}`);
    expect(await dbNames()).toContain(`mitschrift-v-${y.id}`);
    expect((await createIdbAdapter(dbNameFor(y.id)).listNotes()).map((n) => n.title)).toEqual(['Y']);
  });

  it('Entfernen bei noch offener Datenbank in einem anderen Tab: Eintrag bleibt, Hinweis zum Schließen', async () => {
    const x = createAppVault('Blockiert');
    // Eine Verbindung, die auf `versionchange` nicht schließt (wie ein anderer Tab, der die Datenbank noch hält).
    const held = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbNameFor(x.id), 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await expect(removeAppVault(x.id)).rejects.toThrow(/anderen Tab/);
    expect(getAppVault(x.id)).toBeDefined();
    held.close(); // danach klappt es
    await removeAppVault(x.id);
    expect(getAppVault(x.id)).toBeUndefined();
  });
});
