import type { KeyRing } from './crypto';
import { decryptName } from './cloudName';

/** Ein Bereich des Kontos, wie ihn `GET /api/spaces` liefert. */
export interface ServerSpace {
  id: string;
  role: 'owner' | 'editor' | 'viewer';
  status: 'active' | 'pending_key';
  /** Name des Vaults, verschlüsselt mit dem Bereichs-Schlüssel. */
  nameEnc?: string | null;
  createdAt?: number;
}

/** Ein synchronisierter Vault des Kontos, der auf diesem Gerät noch nicht angelegt ist („In der Cloud“). */
export interface CloudVault {
  spaceId: string;
  name: string;
  /** Der Name ließ sich nicht lesen (älterer Bereich ohne Namen oder Schlüssel fehlt) – `name` ist dann ein Platzhalter. */
  anonymous: boolean;
  createdAt: number;
}

export const placeholderName = (spaceId: string) => `Vault ${spaceId.slice(0, 6)}`;

/**
 * Die eigenen Cloud-Vaults, die auf diesem Gerät noch nicht vorkommen. Nur eigene Bereiche (Besitzer, mit Schlüssel): Teams kommen später.
 * Namen werden hier entschlüsselt – der Server liefert sie nur verschlüsselt.
 */
export async function buildCloudList(spaces: ServerSpace[], linked: ReadonlySet<string>, ringFor: (spaceId: string) => Promise<KeyRing | null>): Promise<CloudVault[]> {
  const out: CloudVault[] = [];
  for (const s of spaces) {
    if (s.role !== 'owner' || s.status !== 'active' || linked.has(s.id)) continue;
    let name: string | null = null;
    try {
      const ring = await ringFor(s.id);
      name = ring ? await decryptName(ring, s.id, s.nameEnc) : null;
    } catch {
      /* Schlüssel nicht ladbar: Platzhalter */
    }
    out.push({ spaceId: s.id, name: name ?? placeholderName(s.id), anonymous: !name, createdAt: s.createdAt ?? 0 });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'de') || a.createdAt - b.createdAt);
}
