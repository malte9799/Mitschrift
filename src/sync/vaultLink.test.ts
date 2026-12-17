import 'fake-indexeddb/auto';
import '@/test/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserEnv, type MemoryStorage } from '@/test/env';
import { DEFAULT_APP_VAULT } from '@/storage/appVaults';
import { folderIsEmptyOrLinkedTo, openFolderAdapter, readSyncLinkFile, SYNC_LINK_PATH, writeSyncLinkFile } from '@/storage/vault/folderAdapter';
import { memoryFs, newMemoryFolder } from '@/storage/vault/memoryFs';
import { rememberVault, listVaults } from '@/storage/vault/vaultList';
import { LEGACY_KEY, LinkReadError, MAP_KEY, appVaultSpace, linkedSpaceIds, migrateLegacyConfig, readLink, writeLink } from './vaultLink';

// Der Markdown-Spiegel (Editor-Module) ist hier nicht Thema und braucht ein DOM.
vi.mock('@/storage/vault/mirror', () => ({ buildMirror: async () => '' }));

const noLink = { readSyncLink: async () => null, writeSyncLink: async () => undefined, readKeptSpace: async () => null, writeKeptSpace: async () => undefined };

let ls: MemoryStorage;
beforeEach(() => {
  ls = installBrowserEnv() as MemoryStorage;
  ls.clear();
});

describe('Migration der alten Einstellung `mitschrift:sync`', () => {
  it('gehört zum Standard-App-Speicher und geht nichts verloren (Bereich und altes Geheimnis)', async () => {
    ls.setItem(LEGACY_KEY, JSON.stringify({ spaceId: 'SPACE-A', secret: 'GEHEIM' }));
    expect(migrateLegacyConfig(ls)).toBe('migrated');
    expect(ls.getItem(LEGACY_KEY)).toBeNull();
    expect(await readLink({ kind: 'app', id: DEFAULT_APP_VAULT }, ls)).toEqual({ spaceId: 'SPACE-A', secret: 'GEHEIM' });
    // Andere App-Speicher-Vaults sind davon nicht betroffen.
    expect(await readLink({ kind: 'app', id: 'zweiter' }, ls)).toBeNull();
    // Zweiter Start: nichts mehr zu tun, Ergebnis gleich.
    expect(migrateLegacyConfig(ls)).toBe('none');
    expect(await readLink({ kind: 'app', id: DEFAULT_APP_VAULT }, ls)).toEqual({ spaceId: 'SPACE-A', secret: 'GEHEIM' });
  });

  it('läuft beim ersten Lesen oder Schreiben von selbst, auch ohne Geheimnis', async () => {
    ls.setItem(LEGACY_KEY, JSON.stringify({ spaceId: 'SPACE-B' }));
    expect(await readLink({ kind: 'app', id: DEFAULT_APP_VAULT }, ls)).toEqual({ spaceId: 'SPACE-B' });
    expect(ls.getItem(LEGACY_KEY)).toBeNull();
    expect([...linkedSpaceIds(ls)]).toEqual(['SPACE-B']);
    expect(appVaultSpace(DEFAULT_APP_VAULT, ls)).toBe('SPACE-B');
  });

  it('schreibt vor dem Löschen und lässt den alten Eintrag stehen, wenn er nicht passt oder kaputt ist', () => {
    // Der Standard-Vault ist schon mit einem anderen Bereich verknüpft: nichts wird überschrieben.
    ls.setItem(MAP_KEY, JSON.stringify({ [DEFAULT_APP_VAULT]: { spaceId: 'NEU' } }));
    ls.setItem(LEGACY_KEY, JSON.stringify({ spaceId: 'ALT' }));
    expect(migrateLegacyConfig(ls)).toBe('kept');
    expect(ls.getItem(LEGACY_KEY)).toBe(JSON.stringify({ spaceId: 'ALT' }));
    expect(JSON.parse(ls.getItem(MAP_KEY)!)[DEFAULT_APP_VAULT].spaceId).toBe('NEU');
    // Unlesbar: bleibt unangetastet.
    ls.setItem(LEGACY_KEY, '{kaputt');
    expect(migrateLegacyConfig(ls)).toBe('kept');
    expect(ls.getItem(LEGACY_KEY)).toBe('{kaputt');
  });

  it('nimmt das Geheimnis der alten Einstellung mit, wenn die Zuordnung schon da, aber ohne Geheimnis ist', () => {
    ls.setItem(MAP_KEY, JSON.stringify({ [DEFAULT_APP_VAULT]: { spaceId: 'S' } }));
    ls.setItem(LEGACY_KEY, JSON.stringify({ spaceId: 'S', secret: 'X' }));
    expect(migrateLegacyConfig(ls)).toBe('migrated');
    expect(JSON.parse(ls.getItem(MAP_KEY)!)[DEFAULT_APP_VAULT]).toEqual({ spaceId: 'S', secret: 'X' });
  });

  it('ohne alte Einstellung passiert nichts', () => {
    expect(migrateLegacyConfig(ls)).toBe('none');
    expect(ls.getItem(MAP_KEY)).toBeNull();
  });
});

describe('Zuordnung Vault ↔ Bereich', () => {
  it('App-Speicher-Vaults haben je eine eigene Zuordnung und lassen sich wieder trennen', async () => {
    await writeLink({ kind: 'app', id: 'v1' }, { spaceId: 'S1' }, ls);
    await writeLink({ kind: 'app', id: 'v2' }, { spaceId: 'S2' }, ls);
    expect((await readLink({ kind: 'app', id: 'v1' }, ls))?.spaceId).toBe('S1');
    expect((await readLink({ kind: 'app', id: 'v2' }, ls))?.spaceId).toBe('S2');
    await writeLink({ kind: 'app', id: 'v1' }, null, ls);
    expect(await readLink({ kind: 'app', id: 'v1' }, ls)).toBeNull();
    expect((await readLink({ kind: 'app', id: 'v2' }, ls))?.spaceId).toBe('S2');
  });

  it('Ordner-Vault: Marker `.mitschrift/sync.json` im Ordner – übersteht Umbenennen und Verschieben', async () => {
    const folder = newMemoryFolder();
    const a = await openFolderAdapter(memoryFs(folder, 'Schule'));
    expect(await a.readSyncLink()).toBeNull();
    await writeLink({ kind: 'folder', adapter: a, path: '/Users/x/Schule' }, { spaceId: 'S-FOLDER' }, ls);
    expect(folder.files.has(SYNC_LINK_PATH)).toBe(true);
    expect(JSON.parse(await folder.files.get(SYNC_LINK_PATH)!.text.text())).toEqual({ spaceId: 'S-FOLDER' });
    // Ordner umbenannt und woanders geöffnet: gleiche Dateien, anderer Name und Pfad.
    const moved = await openFolderAdapter(memoryFs(folder, 'Schule 2025'));
    expect(await readLink({ kind: 'folder', adapter: moved, path: '/ganz/woanders/Schule 2025' }, ls)).toEqual({ spaceId: 'S-FOLDER' });
    expect(await readSyncLinkFile(memoryFs(folder))).toEqual({ spaceId: 'S-FOLDER' });
    // Trennen entfernt den Marker; ein kaputter Marker ist ein Lesefehler (nicht „nicht verknüpft“).
    await writeLink({ kind: 'folder', adapter: moved }, null, ls);
    expect(await moved.readSyncLink()).toBeNull();
    folder.files.set(SYNC_LINK_PATH, { text: new Blob(['{kaputt']), mtime: 1 });
    await expect(moved.readSyncLink()).rejects.toThrow();
  });

  it('der Marker stört den Ordner-Speicher nicht (keine Notiz, kein Konflikt)', async () => {
    const folder = newMemoryFolder();
    const a = await openFolderAdapter(memoryFs(folder));
    await a.writeSyncLink({ spaceId: 'S' });
    await a.createNote({ title: 'Eins', content: '' });
    const again = await openFolderAdapter(memoryFs(folder));
    expect((await again.listNotes()).map((n) => n.title)).toEqual(['Eins']);
    expect(await again.listConflicts()).toEqual([]);
  });

  it('Vault-Liste (Ordner) merkt den Bereich fürs Cloud-Symbol und behält ihn beim erneuten Öffnen', async () => {
    rememberVault('/v/Schule');
    await writeLink({ kind: 'folder', adapter: noLink, path: '/v/Schule' }, { spaceId: 'S9' }, ls);
    expect(listVaults().find((v) => v.path === '/v/Schule')?.spaceId).toBe('S9');
    rememberVault('/v/Schule'); // erneut geöffnet
    expect(listVaults().find((v) => v.path === '/v/Schule')?.spaceId).toBe('S9');
    expect(linkedSpaceIds(ls).has('S9')).toBe(true);
    await writeLink({ kind: 'folder', adapter: noLink, path: '/v/Schule' }, null, ls);
    expect(listVaults().find((v) => v.path === '/v/Schule')?.spaceId).toBeUndefined();
  });

  it('Lesefehler ist nicht „kein Sync“: kaputte Zuordnung und unlesbare sync.json werfen', async () => {
    ls.setItem(MAP_KEY, '{kaputt');
    await expect(readLink({ kind: 'app', id: 'x' }, ls)).rejects.toBeInstanceOf(LinkReadError);
    await expect(writeLink({ kind: 'app', id: 'x' }, { spaceId: 'S' }, ls)).rejects.toBeInstanceOf(LinkReadError);
    expect(ls.getItem(MAP_KEY)).toBe('{kaputt'); // nicht überschrieben
    const folder = newMemoryFolder();
    const fs = memoryFs(folder);
    const a = await openFolderAdapter(fs);
    folder.files.set(SYNC_LINK_PATH, { text: new Blob(['{kaputt']), mtime: 5 });
    await expect(readLink({ kind: 'folder', adapter: a }, ls)).rejects.toBeInstanceOf(LinkReadError);
    // Fehlt die Datei einfach, ist es „kein Sync“.
    folder.files.delete(SYNC_LINK_PATH);
    expect(await readLink({ kind: 'folder', adapter: a }, ls)).toBeNull();
  });

  it('Ordner: gemerkter Bereich („behalten“) steht in sync.json neben der Verknüpfung; ein leerer Ordner nur mit sync.json ist für denselben Bereich ok', async () => {
    const folder = newMemoryFolder();
    const fs = memoryFs(folder);
    const a = await openFolderAdapter(fs);
    await a.writeSyncLink({ spaceId: 'S1' });
    await a.writeKeptSpace('S1');
    expect(await a.readSyncLink()).toEqual({ spaceId: 'S1' });
    expect(await a.readKeptSpace()).toBe('S1');
    await a.writeSyncLink(null);
    expect(await a.readSyncLink()).toBeNull();
    expect(await a.readKeptSpace()).toBe('S1');
    await a.writeKeptSpace(null);
    expect(folder.files.has(SYNC_LINK_PATH)).toBe(false);

    const empty = memoryFs(newMemoryFolder());
    expect(await folderIsEmptyOrLinkedTo(empty, 'S1')).toBe(true);
    await writeSyncLinkFile(empty, { spaceId: 'S1' });
    expect(await folderIsEmptyOrLinkedTo(empty, 'S1')).toBe(true); // Wiederholen nach abgebrochenem Versuch
    expect(await folderIsEmptyOrLinkedTo(empty, 'S2')).toBe(false); // anderer Bereich
    await empty.write('Notiz.md', 'x');
    expect(await folderIsEmptyOrLinkedTo(empty, 'S1')).toBe(false);
  });
});
