/**
 * Ende-zu-Ende-Verschlüsselung: Ein zufälliges 32-Byte-Geheimnis je Bereich (steht im Einladungslink, nie auf dem Server).
 * Daraus per HKDF: AES-256-GCM-Schlüssel (Inhalte) und HMAC-Schlüssel (undurchsichtige Dokument-IDs).
 */

export interface SpaceKeys {
  aes: CryptoKey;
  hmac: CryptoKey;
}

/** Neuere TS-Typen mögen `Uint8Array<ArrayBufferLike>` nicht als BufferSource. */
const bs = (u: Uint8Array) => u as unknown as BufferSource;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Neues Geheimnis (base64url) – wandert in den Einladungslink. */
export function generateSecret(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Zufällige Bereichs-ID (128 Bit, base64url) – der Server kennt nur diese. */
export function generateSpaceId(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveKeys(secret: string): Promise<SpaceKeys> {
  const raw = fromBase64Url(secret);
  if (raw.length !== 32) throw new Error('Ungültiger Schlüssel');
  const base = await crypto.subtle.importKey('raw', bs(raw), 'HKDF', false, ['deriveKey']);
  const derive = (info: string, algorithm: AesKeyGenParams | HmacKeyGenParams, usages: KeyUsage[]) =>
    crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bs(new Uint8Array(0)), info: bs(enc.encode(info)) }, base, algorithm, false, usages);
  const [aes, hmac] = await Promise.all([
    derive('mitschrift-sync/aes', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
    derive('mitschrift-sync/docid', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']),
  ]);
  return { aes, hmac };
}

/** Verschlüsselt; die zufällige 12-Byte-IV steht vorn. */
export async function encrypt(keys: SpaceKeys, plain: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keys.aes, bs(plain)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

/** Wirft bei falschem Schlüssel oder veränderten Daten. */
export async function decrypt(keys: SpaceKeys, data: Uint8Array): Promise<Uint8Array> {
  if (data.length < 13) throw new Error('Daten zu kurz');
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(data.subarray(0, 12)) }, keys.aes, bs(data.subarray(12))));
}

/** Undurchsichtige Dokument-ID für den Server: HMAC über „index“ bzw. „n:<Notiz-ID>“. Stabil, verrät die Notiz-ID nicht. */
export async function docIdFor(keys: SpaceKeys, docKey: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', keys.hmac, bs(enc.encode(docKey)))));
}

/** Klartext einer Nachricht: [2 Byte Länge][docKey UTF-8][Yjs-Update]. Der Schlüssel des Dokuments reist so nur verschlüsselt. */
export function pack(docKey: string, payload: Uint8Array): Uint8Array {
  const k = enc.encode(docKey);
  const out = new Uint8Array(2 + k.length + payload.length);
  out[0] = k.length >> 8;
  out[1] = k.length & 255;
  out.set(k, 2);
  out.set(payload, 2 + k.length);
  return out;
}

export function unpack(data: Uint8Array): { docKey: string; payload: Uint8Array } {
  const n = (data[0] << 8) | data[1];
  return { docKey: dec.decode(data.subarray(2, 2 + n)), payload: data.subarray(2 + n) };
}
