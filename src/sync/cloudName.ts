import { KeyRing, decrypt, encrypt, fromBase64Url, toBase64Url } from './crypto';

/**
 * Name eines synchronisierten Vaults in der Cloud: mit dem Bereichs-Schlüssel verschlüsselt, der Server sieht ihn nie.
 * Der Klartext enthält die Bereichs-ID, damit der Server den Namen eines Bereichs nicht unter einem anderen ausgeben kann.
 */
export async function encryptName(ring: KeyRing, spaceId: string, name: string): Promise<string> {
  return toBase64Url(await encrypt(ring, new TextEncoder().encode(JSON.stringify({ s: spaceId, n: name }))));
}

/** `null`, wenn sich der Name nicht lesen lässt (fehlender Schlüssel, beschädigt, gehört zu einem anderen Bereich). */
export async function decryptName(ring: KeyRing, spaceId: string, nameEnc: string | null | undefined): Promise<string | null> {
  if (!nameEnc) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(await decrypt(ring, fromBase64Url(nameEnc)))) as { s?: unknown; n?: unknown };
    return v.s === spaceId && typeof v.n === 'string' && v.n ? v.n : null;
  } catch {
    return null;
  }
}
