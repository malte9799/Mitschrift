import { readLink, writeLink, type LinkTarget, type SyncConfig } from './vaultLink';

/** Was beim Ein- und Ausschalten des Syncs eines Vaults gegen Server und lokale Daten läuft (in Tests austauschbar). */
export interface SwitchDeps {
  /** Legt den Bereich auf dem Server an (Name verschlüsselt) und liefert seine ID. */
  createSpace(name: string): Promise<string>;
  /** Löscht den Bereich auf dem Server (Besitzer). Ein schon gelöschter Bereich ist kein Fehler. */
  deleteSpace(spaceId: string): Promise<void>;
  /** Löscht den lokalen Sync-Zustand dieses Geräts für den Bereich (Notizen bleiben). */
  destroyLocal(spaceId: string): Promise<void>;
}

export type CloudCopy = 'keep' | 'delete';

/** Verknüpft den Vault mit einem neuen Bereich. Wirft, wenn er schon verknüpft ist. */
export async function enableFor(deps: SwitchDeps, target: LinkTarget, name: string): Promise<SyncConfig> {
  if ((await readLink(target)) !== null) throw new Error('Für diesen Vault ist der Sync schon an.');
  const spaceId = await deps.createSpace(name);
  const c = { spaceId };
  await writeLink(target, c);
  return c;
}

/**
 * Trennt den Vault vom Bereich; die Notizen bleiben. `delete` fragt zuerst den Server (scheitert das, ändert sich nichts), `keep` lässt
 * die Cloud-Kopie für die anderen Geräte stehen. Liefert die frühere Bereichs-ID (`null`, wenn der Vault nicht verknüpft war).
 * `beforeLocal` läuft vor dem lokalen Trennen (z. B. Engine anhalten).
 */
export async function disableFor(deps: SwitchDeps, target: LinkTarget, cloud: CloudCopy, beforeLocal?: () => void): Promise<string | null> {
  const c = await readLink(target);
  if (!c) return null;
  if (cloud === 'delete') await deps.deleteSpace(c.spaceId);
  beforeLocal?.();
  await writeLink(target, null);
  await deps.destroyLocal(c.spaceId);
  return c.spaceId;
}
