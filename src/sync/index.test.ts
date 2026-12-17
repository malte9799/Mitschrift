import 'fake-indexeddb/auto';
import '@/test/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserEnv } from '@/test/env';

// Netz, Konto und Editor-Module sind hier nicht Thema: Schlüssel kommen aus einer steuerbaren Zusage, `createVaultSync` ist ein Fake.
let releaseRing: (r: unknown) => void = () => undefined;
vi.mock('@/account/client', () => ({ ApiError: class extends Error { status = 0 }, api: vi.fn(), authHeaders: () => ({}) }));
vi.mock('@/account/keyState', () => ({ getKeyState: () => 'ready', refreshKeyState: async () => 'ready' }));
vi.mock('@/account/useSession', () => ({ currentUser: async () => ({}) }));
vi.mock('@/ui/Dialog', () => ({ choiceDialog: vi.fn(), confirmDialog: vi.fn() }));
vi.mock('./spaceKeys', () => ({
  acceptInviteWithProof: vi.fn(),
  approvePending: vi.fn(),
  createSpaceWithKey: vi.fn(),
  fetchMembers: vi.fn(),
  loadKeyRing: () => new Promise((r) => (releaseRing = r)),
  migrateLegacySecret: vi.fn(),
  putSpaceName: vi.fn(),
  rotateKey: vi.fn(),
}));
vi.mock('./transport', () => ({ apiBase: () => '', httpTransport: () => ({}), linkOrigin: () => '' }));
vi.mock('./sharing', () => ({ keepSharesLocally: async () => undefined, setSharingEngine: vi.fn() }));
const stopped = vi.fn();
const started = vi.fn();
vi.mock('./vaultSync', () => ({
  createVaultSync: () => ({
    engine: { subscribe: () => () => undefined, getStatus: () => ({ conn: 'online', pending: 0, seeding: null }) },
    hooks: {},
    start: async () => void started(),
    stop: () => void stopped(),
  }),
}));
vi.mock('@/storage/vault', () => ({ getVaultState: () => ({ kind: 'browser' }), getFolderAdapter: () => null, openAppVault: vi.fn() }));

import * as sync from './index';
import { linkedSpaceIds, writeLink } from './vaultLink';

beforeEach(async () => {
  installBrowserEnv().clear();
  vi.clearAllMocks();
  sync.stopSync();
});

describe('startSync / stopSync', () => {
  it('stopSync während des Starts: der Start bricht ab, startet keine Engine und blockiert einen späteren Start nicht', async () => {
    await writeLink({ kind: 'app', id: 'default' }, { spaceId: 'S1' });
    await sync.loadVaultLink();
    const p = sync.startSync();
    await new Promise((r) => setTimeout(r, 10)); // doStart wartet auf die Schlüssel
    sync.stopSync();
    releaseRing({ refresh: undefined });
    await p;
    expect(started).not.toHaveBeenCalled();
    expect(sync.getEngine()).toBeNull();
    // Ein neuer Start läuft normal (nicht von der Altlast blockiert).
    const p2 = sync.startSync();
    await new Promise((r) => setTimeout(r, 10));
    releaseRing({ refresh: undefined });
    await p2;
    expect(started).toHaveBeenCalledTimes(1);
    expect(sync.getEngine()).not.toBeNull();
    sync.stopSync();
  });
});

describe('Verknüpfung', () => {
  it('Beitritt (Altbestand) zu einem Bereich, den ein anderer Vault schon nutzt, wird abgelehnt', async () => {
    await writeLink({ kind: 'app', id: 'anderer' }, { spaceId: 'SHARED' });
    await sync.loadVaultLink(); // dieser Vault (default) ist nicht verknüpft
    expect(linkedSpaceIds().has('SHARED')).toBe(true);
    await expect(sync.joinSpace('SHARED')).rejects.toThrow(/anderen Vault/);
    expect(sync.getSyncConfig()).toBeNull();
  });

  it('nicht lesbare Verknüpfung: Fehlerzustand statt „Sync aus“, Einschalten legt nichts an', async () => {
    localStorage.setItem('mitschrift:sync-spaces', '{kaputt');
    expect(await sync.loadVaultLink()).toBeNull();
    expect(sync.getLinkError()).not.toBeNull();
    await expect(sync.enableSyncFor({ kind: 'app', id: 'default' }, 'X')).rejects.toThrow(/ließ sich nicht lesen/);
  });
});
