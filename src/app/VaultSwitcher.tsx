import { useRef } from 'react';
import { Icon } from '@/ui/Icon';
import { builtinStorageName, isTauri } from '@/platform';
import { openVault, setVaultManagerOpen, useVaultState, vaultName } from '@/storage/vault';
import { useVaultList } from '@/storage/vault/vaultList';
import { askMigration } from './vaultPrompts';

/**
 * App: aktueller Vault unten in der Seitenleiste. Ein Klick öffnet ein natives Menü mit allen Vaults
 * und „Vaults verwalten …“ – wie in Obsidian. Im Browser nichts.
 */
export function VaultSwitcher() {
  const state = useVaultState();
  const vaults = useVaultList();
  const ref = useRef<HTMLButtonElement>(null);
  if (!isTauri) return null;

  const current = state.kind === 'folder' ? state.path : undefined;
  const label = state.kind === 'folder' ? state.name : builtinStorageName;

  async function openMenu() {
    const { Menu, CheckMenuItem, MenuItem, PredefinedMenuItem } = await import('@tauri-apps/api/menu');
    const { LogicalPosition } = await import('@tauri-apps/api/dpi');
    const items = await Promise.all([
      ...vaults.map((v) =>
        CheckMenuItem.new({
          text: vaultName(v.path),
          checked: v.path === current,
          action: () => void (v.path !== current && openVault(v.path, askMigration)),
        }),
      ),
      ...(vaults.length ? [PredefinedMenuItem.new({ item: 'Separator' })] : []),
      MenuItem.new({ text: 'Vaults verwalten …', action: () => setVaultManagerOpen(true) }),
    ]);
    const menu = await Menu.new({ items });
    const r = ref.current?.getBoundingClientRect();
    // Über dem Knopf aufklappen (wie Obsidian); macOS schiebt das Menü selbst in den sichtbaren Bereich.
    await menu.popup(r ? new LogicalPosition(r.left, r.top - 8 - (vaults.length + 2) * 22) : undefined);
  }

  return (
    <button ref={ref} type="button" className="vault-switch" onClick={() => void openMenu()} aria-haspopup="menu" title="Vault wechseln">
      <Icon name="folder" className="vault-switch-ico" />
      <span className="vault-switch-name">{label}</span>
      <Icon name="chevron" className="vault-switch-chev" />
    </button>
  );
}
