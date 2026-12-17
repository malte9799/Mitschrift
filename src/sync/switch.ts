import { readKept, readLink, writeKept, writeLink, type LinkTarget, type SyncConfig } from './vaultLink';

/** Was beim Ein- und Ausschalten des Syncs eines Vaults gegen Server und lokale Daten läuft (in Tests austauschbar). */
export interface SwitchDeps {
  /** Legt den Bereich auf dem Server an (Name verschlüsselt) und liefert seine ID. */
  createSpace(name: string): Promise<string>;
  /** Löscht den Bereich auf dem Server (Besitzer). Ein schon gelöschter Bereich ist kein Fehler. */
  deleteSpace(spaceId: string): Promise<void>;
  /** Löscht den lokalen Sync-Zustand dieses Geräts für den Bereich (Notizen bleiben). */
  destroyLocal(spaceId: string): Promise<void>;
  /**
   * Gibt es den Bereich (noch) auf dem Server und gehört er diesem Konto? Wirft, wenn sich das nicht klären lässt (offline) –
   * dann wird kein neuer Bereich angelegt. Ohne diese Funktion gilt ein zurückgebliebener Bereich als nicht mehr da.
   */
  spaceExists?(spaceId: string): Promise<boolean>;
}

export type CloudCopy = 'keep' | 'delete';

/**
 * Verknüpft den Vault mit einem Bereich. Wirft, wenn er schon verknüpft ist. Blieb beim letzten Ausschalten eine Cloud-Kopie stehen
 * („behalten“) und gibt es sie noch, wird der Vault wieder mit ihr verbunden (`reconnected`) – so entsteht keine zweite Kopie.
 * Die Notizen gleichen sich dann ohne Duplikate ab: Der Abgleich legt nur an, was der Bereich noch nicht kennt.
 */
export async function enableFor(deps: SwitchDeps, target: LinkTarget, name: string): Promise<SyncConfig & { reconnected?: boolean }> {
  if ((await readLink(target)) !== null) throw new Error('Für diesen Vault ist der Sync schon an.');
  const kept = await readKept(target);
  if (kept && (await deps.spaceExists?.(kept))) {
    const c = { spaceId: kept };
    await writeLink(target, c);
    await writeKept(target, null);
    return { ...c, reconnected: true };
  }
  const spaceId = await deps.createSpace(name);
  const c = { spaceId };
  await writeLink(target, c);
  if (kept) await writeKept(target, null); // die alte Cloud-Kopie gibt es nicht mehr
  return c;
}

/**
 * Trennt den Vault vom Bereich; die Notizen bleiben. `delete` fragt zuerst den Server (scheitert das, ändert sich nichts), `keep` lässt
 * die Cloud-Kopie für die anderen Geräte stehen und merkt sie sich für ein erneutes Einschalten. Liefert die frühere Bereichs-ID
 * (`null`, wenn der Vault nicht verknüpft war). `beforeLocal` läuft vor dem lokalen Trennen (z. B. Engine anhalten).
 */
export async function disableFor(deps: SwitchDeps, target: LinkTarget, cloud: CloudCopy, beforeLocal?: () => void): Promise<string | null> {
  const c = await readLink(target);
  if (!c) return null;
  if (cloud === 'delete') await deps.deleteSpace(c.spaceId);
  beforeLocal?.();
  // Erst merken, dann trennen: bricht etwas dazwischen ab, ist der Vault noch verbunden und nichts geht verloren.
  await writeKept(target, cloud === 'keep' ? c.spaceId : null);
  await writeLink(target, null);
  await deps.destroyLocal(c.spaceId);
  return c.spaceId;
}
