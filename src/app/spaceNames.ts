import { api } from '@/account/client';
import type { KeyRing } from '@/sync/crypto';
import type { ServerSpace } from '@/sync/cloudVaults';

/** Eigene Bereiche mit entschlüsseltem Vault-Namen (für die Speicher-Übersicht). Bereiche, deren Name sich nicht lesen lässt, fehlen im Ergebnis. */
export async function listSpacesWithNames(
  ringFor: (spaceId: string) => Promise<KeyRing | null>,
  decrypt: (ring: KeyRing, spaceId: string, nameEnc: string | null | undefined) => Promise<string | null>,
): Promise<Record<string, string>> {
  const { spaces } = await api<{ spaces: ServerSpace[] }>('GET', '/api/spaces');
  const out: Record<string, string> = {};
  for (const s of spaces) {
    if (s.role !== 'owner' || s.status !== 'active') continue;
    try {
      const ring = await ringFor(s.id);
      const name = ring ? await decrypt(ring, s.id, s.nameEnc) : null;
      if (name) out[s.id] = name;
    } catch {
      /* ohne Schlüssel: Kurz-ID */
    }
  }
  return out;
}
