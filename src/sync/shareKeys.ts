/**
 * Schlüssel einer Freigabe für eingeladene Personen: Freigabe-Schlüssel (und bei Bearbeitern kein Schreib-Geheimnis – die Rolle
 * vergibt der Server) als „Sealed Box“ für den öffentlichen Konto-Schlüssel (X25519). Der Server sieht nur das Versiegelte.
 * Die Version bindet den Schlüssel an eine Rotation (altes Versiegeltes passt nicht zur neuen Version).
 */
import { KeyRing, decrypt, encrypt, fromBase64Url, toBase64Url } from './crypto';
import { openSealed, seal } from './keys';

const aad = (shareId: string, version: number) => `share:${shareId}:v${version}`;
const te = new TextEncoder();
const td = new TextDecoder();

export async function sealShareKey(recipient: Uint8Array, key: string, shareId: string, version: number): Promise<string> {
  return toBase64Url(await seal(recipient, fromBase64Url(key), aad(shareId, version)));
}

export async function openShareKey(privateKey: Uint8Array, sealed: string, shareId: string, version: number): Promise<string> {
  return toBase64Url(await openSealed(privateKey, fromBase64Url(sealed), aad(shareId, version)));
}

/** Titel einer Freigabe mit dem Freigabe-Schlüssel verschlüsseln (für die Liste „Mit mir geteilt“, ohne den Raum zu öffnen). */
export async function encryptShareTitle(key: string, title: string): Promise<string> {
  const ring = await KeyRing.fromSecrets({ 1: key });
  return toBase64Url(await encrypt(ring, te.encode(title)));
}

export async function decryptShareTitle(key: string, titleEnc: string): Promise<string | null> {
  try {
    const ring = await KeyRing.fromSecrets({ 1: key });
    return td.decode(await decrypt(ring, fromBase64Url(titleEnc)));
  } catch {
    return null;
  }
}
