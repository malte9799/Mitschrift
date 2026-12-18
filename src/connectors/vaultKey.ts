import { getVaultState } from '@/storage/vault';
import { activeAppVaultId } from '@/storage/appVaults';

/** Schlüssel des offenen Vaults – derselbe wie `useCurrentVault().key`. Daran hängt die MCP-Freigabe. */
export function currentVaultKey(): string {
  const state = getVaultState();
  if (state.kind === 'folder') return `folder:${state.path ?? state.name}`;
  return `app:${activeAppVaultId()}`;
}
