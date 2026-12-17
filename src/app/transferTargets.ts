import { isTauri } from '@/platform';
import { createIdbAdapter } from '@/storage/idbAdapter';
import { activeAppVaultId, dbNameFor, listAppVaults } from '@/storage/appVaults';
import { getVaultState } from '@/storage/vault';
import { listVaults, vaultName } from '@/storage/vault/vaultList';
import type { StorageAdapter } from '@/storage/types';

/** Ein Vault auf diesem Gerät, in den man Notizen kopieren oder verschieben kann. */
export interface TransferTarget {
  id: string;
  name: string;
  kind: 'app' | 'folder';
  open(): Promise<StorageAdapter>;
}

/** Alle anderen Vaults dieses Geräts: App-Speicher-Vaults und (in der App) Ordner-Vaults. */
export function transferTargets(): TransferTarget[] {
  const state = getVaultState();
  const inApp = state.kind === 'browser';
  const out: TransferTarget[] = listAppVaults()
    .filter((v) => !(inApp && v.id === activeAppVaultId()))
    .map((v) => ({ id: `app:${v.id}`, name: v.name, kind: 'app' as const, open: async () => createIdbAdapter(dbNameFor(v.id)) }));
  if (isTauri) {
    const current = state.kind === 'folder' ? state.path : undefined;
    for (const v of listVaults()) {
      if (v.path === current) continue;
      out.push({
        id: `folder:${v.path}`,
        name: vaultName(v.path),
        kind: 'folder',
        open: async () => {
          const [{ tauriFs }, { openFolderAdapter }] = await Promise.all([import('@/storage/vault/tauriFs'), import('@/storage/vault/folderAdapter')]);
          return openFolderAdapter(tauriFs(v.path));
        },
      });
    }
  }
  return out;
}
