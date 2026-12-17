import { useRef } from 'react';
import { Icon } from '@/ui/Icon';
import { showContextMenu, type CtxEntry, type CtxItem } from '@/ui/contextMenu';
import { isTauri } from '@/platform';
import { openAppVault, openVault, setVaultManagerOpen, useVaultState, vaultName } from '@/storage/vault';
import { activeAppVaultId, useAppVaults } from '@/storage/appVaults';
import { useVaultList } from '@/storage/vault/vaultList';
import { betaEnabled } from '@/sync/beta';
import { useLinkVersion, useSyncConfig } from '@/sync';
import { DEFAULT_APP_VAULT } from '@/storage/appVaults';
import { builtinStorageName } from '@/platform';
import { useVaultLook } from '@/storage/vaultLook';
import { appVaultSpace } from '@/sync/vaultLink';
import { openKeyDialog, openLogin } from '@/account';
import { CloudBadge, useCloudBadge } from './CloudBadge';
import { askMigration } from './vaultPrompts';

/**
 * Name und Art des offenen Vaults für den Kopf der Seitenleiste: Ordner → Ordnername, App-Speicher → sein Name.
 * Der nie umbenannte Standard-App-Speicher heißt dort „Mitschrift“.
 */
export interface CurrentVault {
  /** Angezeigter Name (Ordner: eigener Anzeigename oder Ordnername; unbenannter Standard-Speicher: „Mitschrift“). */
  name: string;
  kind: 'folder' | 'app';
  synced: boolean;
  /** Schlüssel für Bild und Anzeigename (siehe `vaultLook`). */
  key: string;
  image?: string;
  /** Ordnerpfad bzw. ID des App-Speichers. */
  path?: string;
  appId?: string;
  /** Name, wie er ohne eigene Angabe hieße (Ordnername) – für Platzhalter und „Zurücksetzen“. */
  defaultName: string;
}

export function useCurrentVault(): CurrentVault {
  const state = useVaultState();
  const appVaults = useAppVaults();
  const link = useSyncConfig();
  useLinkVersion();
  const synced = betaEnabled() && !!link;
  const id = activeAppVaultId();
  const key = state.kind === 'folder' ? `folder:${state.path ?? state.name}` : `app:${id}`;
  const look = useVaultLook(key);
  if (state.kind === 'folder') return { name: look.name || state.name, kind: 'folder', synced, key, image: look.image, path: state.path, defaultName: state.name };
  const v = appVaults.find((a) => a.id === id);
  const unnamed = !v || (id === DEFAULT_APP_VAULT && v.name === builtinStorageName);
  return { name: unnamed ? 'Mitschrift' : v.name, kind: 'app', synced, key, image: look.image, appId: id, defaultName: 'Mitschrift' };
}

/**
 * Aktueller Vault unten in der Seitenleiste, mit Cloud-Symbol und Zustand, wenn er synchronisiert wird. Ein Klick öffnet ein Menü
 * mit allen Vaults und „Vaults verwalten …“ – wie in Obsidian. Im Browser nur, wenn es etwas zu wechseln gibt (Sync an, Ordner,
 * mehrere App-Speicher).
 */
export function VaultSwitcher() {
  const state = useVaultState();
  const vaults = useVaultList();
  const appVaults = useAppVaults();
  const link = useSyncConfig();
  useLinkVersion();
  const ref = useRef<HTMLButtonElement>(null);
  const badge = useCloudBadge();
  const syncOn = betaEnabled();
  if (!isTauri && !syncOn && appVaults.length < 2 && state.kind !== 'folder') return null;

  const currentApp = activeAppVaultId();
  const current = state.kind === 'folder' ? state.path : undefined;
  const label = state.kind === 'folder' ? state.name : (appVaults.find((v) => v.id === currentApp)?.name ?? 'App-Speicher');
  const synced = syncOn && !!link;

  function openMenu(e: React.MouseEvent) {
    const cloud = (spaceId: string | null | undefined): CtxItem['badge'] =>
      syncOn && spaceId ? { icon: 'cloud', label: 'Sync an' } : undefined;
    // Sync ist an, läuft aber nicht: den Weg dorthin gleich oben anbieten.
    const fix: CtxEntry[] = !synced
      ? []
      : badge.fix === 'login'
        ? [{ label: 'Anmelden, um zu synchronisieren …', action: () => openLogin('Melde dich an, damit dieser Vault wieder synchronisiert wird.') }, { type: 'separator' }]
        : badge.fix === 'unlock'
          ? [{ label: 'Konto entsperren, um zu synchronisieren …', action: () => openKeyDialog('unlock') }, { type: 'separator' }]
          : [];
    const entries: CtxEntry[] = [
      ...fix,
      ...appVaults.map(
        (v): CtxEntry => ({
          label: v.name,
          badge: cloud(v.id === currentApp && state.kind === 'browser' ? link?.spaceId : appVaultSpace(v.id)),
          checked: state.kind === 'browser' && v.id === currentApp,
          action: () => void (!(state.kind === 'browser' && v.id === currentApp) && openAppVault(v.id)),
        }),
      ),
      ...(isTauri
        ? vaults.map(
            (v): CtxEntry => ({
              label: vaultName(v.path),
              badge: cloud(v.path === current ? link?.spaceId : v.spaceId),
              checked: v.path === current,
              action: () => void (v.path !== current && openVault(v.path, askMigration)),
            }),
          )
        : []),
      { type: 'separator' },
      { label: 'Vaults verwalten …', action: () => setVaultManagerOpen(true) },
    ];
    showContextMenu(e, entries);
  }

  return (
    <button ref={ref} type="button" className="vault-switch" onClick={openMenu} aria-haspopup="menu" title="Vault wechseln">
      <Icon name="folder" className="vault-switch-ico" />
      <span className="vault-switch-name">{label}</span>
      {synced && <CloudBadge live />}
      <Icon name="chevron" className="vault-switch-chev" />
    </button>
  );
}
