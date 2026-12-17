/**
 * Schlüssel einer Freigabe für eingeladene Personen: Freigabe-Schlüssel (und bei Bearbeitern kein Schreib-Geheimnis – die Rolle
 * vergibt der Server) als „Sealed Box“ für den öffentlichen Konto-Schlüssel (X25519). Der Server sieht nur das Versiegelte.
 * Die Version bindet den Schlüssel an eine Rotation (altes Versiegeltes passt nicht zur neuen Version).
 */
import { x25519 } from '@noble/curves/ed25519.js';
import { KeyRing, decrypt, encrypt, fromBase64Url, toBase64Url } from './crypto';
import { concat, openSealed, publicKeyOf, seal } from './keys';

const aad = (shareId: string, version: number) => `share:${shareId}:v${version}`;
const te = new TextEncoder();
const td = new TextDecoder();
const bs = (u: Uint8Array) => u as unknown as BufferSource;

/**
 * Herkunft des versiegelten Schlüssels. Eine Sealed Box kann jeder für jeden bauen, der den öffentlichen Schlüssel kennt – auch der Server
 * oder eine andere eingeladene Person. Darum hängt der Besitzer einen MAC an: HMAC über Zweck, Freigabe, Version und das Versiegelte, mit einem
 * Schlüssel aus dem statischen X25519-Austausch zwischen Konto-Schlüssel des Besitzers und der Person (beide Seiten kommen auf dasselbe Geheimnis).
 * Der Server kann den MAC nicht bilden. Grenze: Die Person kennt den öffentlichen Schlüssel des Besitzers nur vom Server und prüft ihn ab dem ersten
 * Sehen auf Änderungen (`pinKey`); beim allerersten Mal ist ein Server, der gleich beide Schlüssel tauscht, nicht zu erkennen.
 */
const SEALED_LEN = 32 + 12 + 32 + 16;
const MAC_LEN = 32;

async function macFor(own: Uint8Array, other: Uint8Array, ownerPub: Uint8Array, recipientPub: Uint8Array, shareId: string, version: number, sealed: Uint8Array): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', bs(x25519.getSharedSecret(own, other)), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: bs(concat(ownerPub, recipientPub)), info: bs(te.encode('mitschrift/share-seal-auth')) },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, bs(concat(te.encode(`${aad(shareId, version)}\0`), sealed))));
}

/** Schlüssel für `recipient` versiegeln. Mit `ownerPrivateKey` kommt der Herkunfts-MAC dazu (Ergebnis: Versiegeltes + 32 Byte MAC). */
export async function sealShareKey(recipient: Uint8Array, key: string, shareId: string, version: number, ownerPrivateKey?: Uint8Array): Promise<string> {
  const sealed = await seal(recipient, fromBase64Url(key), aad(shareId, version));
  if (!ownerPrivateKey) return toBase64Url(sealed);
  const mac = await macFor(ownerPrivateKey, recipient, publicKeyOf(ownerPrivateKey), recipient, shareId, version, sealed);
  return toBase64Url(concat(sealed, mac));
}

export async function openShareKey(privateKey: Uint8Array, sealed: string, shareId: string, version: number): Promise<string> {
  const raw = fromBase64Url(sealed);
  // Ein angehängter MAC wird hier nicht geprüft (siehe `openShareKeyFrom`); das Versiegelte ist derselbe Teil.
  return toBase64Url(await openSealed(privateKey, raw.length === SEALED_LEN + MAC_LEN ? raw.subarray(0, SEALED_LEN) : raw, aad(shareId, version)));
}

export interface OpenedKey {
  key: string;
  /** `true`: der MAC stimmt, der Schlüssel stammt vom Besitzer. `false`: ältere Einladung ohne MAC (Herkunft nicht prüfbar). */
  authenticated: boolean;
}

/**
 * Wie `openShareKey`, prüft aber die Herkunft: Hat das Versiegelte einen MAC, muss er zum öffentlichen Schlüssel des Besitzers passen (sonst Fehler).
 * Ohne MAC (Einladung aus der Zeit davor) kommt `authenticated: false` zurück.
 */
export async function openShareKeyFrom(privateKey: Uint8Array, sealed: string, shareId: string, version: number, ownerPublicKey: Uint8Array): Promise<OpenedKey> {
  const raw = fromBase64Url(sealed);
  const key = await openShareKey(privateKey, sealed, shareId, version);
  if (raw.length !== SEALED_LEN + MAC_LEN) return { key, authenticated: false };
  const body = raw.subarray(0, SEALED_LEN);
  const want = await macFor(privateKey, ownerPublicKey, ownerPublicKey, publicKeyOf(privateKey), shareId, version, body);
  const got = raw.subarray(SEALED_LEN);
  let diff = 0;
  for (let i = 0; i < MAC_LEN; i++) diff |= want[i] ^ got[i];
  if (diff !== 0) throw new Error('Der Schlüssel stammt nicht vom Besitzer.');
  return { key, authenticated: true };
}

// ---- Öffentliche Schlüssel merken (Trust on first use) ---------------------------------------------------------------------

const PIN_STORE = 'mitschrift:share-key-pins';
const memoryPins: Record<string, string> = {};

function readPins(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(PIN_STORE) ?? '{}') as unknown;
    return v && typeof v === 'object' ? { ...memoryPins, ...(v as Record<string, string>) } : { ...memoryPins };
  } catch {
    return { ...memoryPins };
  }
}
function writePin(id: string, publicKey: string) {
  try {
    localStorage.setItem(PIN_STORE, JSON.stringify({ ...readPins(), [id]: publicKey }));
    delete memoryPins[id];
  } catch {
    memoryPins[id] = publicKey; // gilt dann nur bis zum Neuladen
  }
}

/** Der öffentliche Schlüssel einer Person hat sich seit dem ersten Sehen geändert. Es wird nichts versiegelt, bis der Besitzer ihn bestätigt (`trustKey`). */
export class KeyChangedError extends Error {
  constructor(
    public email: string,
    public publicKey: string,
  ) {
    super(
      `Der Schlüssel von ${email} hat sich geändert. Das passiert, wenn die Person ihr Konto neu eingerichtet hat – oder wenn jemand versucht, sich einzuschleusen. Frage die Person und bestätige den neuen Schlüssel erst dann.`,
    );
    this.name = 'KeyChangedError';
  }
}

const pinId = (scope: 'invitee' | 'owner', email: string) => `${scope}:${email.trim().toLowerCase()}`;

/** Beim ersten Sehen merken, danach muss der Schlüssel gleich bleiben (sonst `KeyChangedError`). */
export function pinKey(scope: 'invitee' | 'owner', email: string, publicKey: string): void {
  const id = pinId(scope, email);
  const known = readPins()[id];
  if (!known) return writePin(id, publicKey);
  if (known !== publicKey) throw new KeyChangedError(email, publicKey);
}

/** Der Besitzer hat den neuen Schlüssel einer Person bestätigt. */
export const trustKey = (scope: 'invitee' | 'owner', email: string, publicKey: string) => writePin(pinId(scope, email), publicKey);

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
