/**
 * Ende-zu-Ende-Verschlüsselung: Ein zufälliges 32-Byte-Geheimnis je Bereich und Version. Es reist nur verpackt (für den
 * öffentlichen Schlüssel jedes Mitglieds, siehe keys.ts) und liegt nie im Klartext auf dem Server.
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

/** Neues Geheimnis (base64url) – ein Bereichs-Geheimnis; es wandert verpackt zu den Mitgliedern, nie im Klartext zum Server. */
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

/** Der Schlüssel dieser Version fehlt auf dem Gerät (z. B. nach dem Entfernen aus dem Bereich oder vor dem Abruf). */
export class MissingKeyError extends Error {
  constructor(public version: number) {
    super(`Schlüssel-Version ${version} fehlt`);
  }
}

/**
 * Alle Schlüssel-Versionen eines Bereichs auf diesem Gerät. Neue Nachrichten nutzen `current`; jede Nachricht trägt ihre
 * Version, so bleiben ältere lesbar. Der Schlüssel für Dokument-IDs stammt für immer aus Version 1 – die IDs bleiben
 * über Rotationen hinweg stabil.
 */
export class KeyRing {
  current: number;
  /** Holt fehlende Versionen vom Server und trägt sie ein (von der App gesetzt). */
  refresh?: (force?: boolean) => Promise<void>;
  private constructor(
    readonly hmac: CryptoKey,
    private aesKeys: Map<number, CryptoKey>,
    private secrets: Map<number, string>,
    current: number,
  ) {
    this.current = current;
  }

  /** `secrets`: Version → Bereichs-Geheimnis (base64url). Version 1 ist Pflicht (Dokument-IDs). */
  static async fromSecrets(secrets: Record<number, string>, current?: number): Promise<KeyRing> {
    const versions = Object.keys(secrets).map(Number).sort((a, b) => a - b);
    if (!secrets[1]) throw new Error('Version 1 des Schlüssels fehlt');
    const aes = new Map<number, CryptoKey>();
    let hmac!: CryptoKey;
    for (const v of versions) {
      const k = await deriveKeys(secrets[v]);
      aes.set(v, k.aes);
      if (v === 1) hmac = k.hmac;
    }
    return new KeyRing(hmac, aes, new Map(versions.map((v) => [v, secrets[v]])), current ?? versions[versions.length - 1]);
  }

  has(version: number) {
    return this.aesKeys.has(version);
  }

  versions() {
    return [...this.aesKeys.keys()].sort((a, b) => a - b);
  }

  async add(version: number, secret: string) {
    if (this.aesKeys.has(version)) return;
    this.aesKeys.set(version, (await deriveKeys(secret)).aes);
    this.secrets.set(version, secret);
  }

  /** Bereichs-Geheimnis einer Version (nur im Speicher), um es für neue Mitglieder zu verpacken. */
  secret(version: number): string {
    const s = this.secrets.get(version);
    if (!s) throw new MissingKeyError(version);
    return s;
  }

  /** Alle Geheimnisse (Version → base64url), um sie lokal verschlüsselt zwischenzuspeichern. */
  allSecrets(): Record<number, string> {
    return Object.fromEntries(this.secrets);
  }

  aes(version: number): CryptoKey {
    const k = this.aesKeys.get(version);
    if (!k) throw new MissingKeyError(version);
    return k;
  }
}

/** Kopf jeder Nachricht: 2 Byte Schlüssel-Version (Big Endian), dann 12 Byte IV, dann Chiffretext. */
const HEADER = 2;

/** Verschlüsselt mit der aktuellen Version. */
export async function encrypt(ring: KeyRing, plain: Uint8Array): Promise<Uint8Array> {
  const version = ring.current;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ring.aes(version), bs(plain)));
  const out = new Uint8Array(HEADER + 12 + ct.length);
  out[0] = version >> 8;
  out[1] = version & 255;
  out.set(iv, HEADER);
  out.set(ct, HEADER + 12);
  return out;
}

/** Schlüssel-Version einer Nachricht (ohne zu entschlüsseln). */
export function versionOf(data: Uint8Array): number {
  return (data[0] << 8) | data[1];
}

/**
 * Wirft bei falschem Schlüssel oder veränderten Daten, `MissingKeyError`, wenn die Version fehlt.
 * Nachrichten aus Phase 1 hatten keinen Kopf (IV am Anfang, Version 1): Schlägt die neue Lesart fehl, wird so noch einmal versucht.
 */
export async function decrypt(ring: KeyRing, data: Uint8Array): Promise<Uint8Array> {
  if (data.length < HEADER + 13) throw new Error('Daten zu kurz');
  const version = versionOf(data);
  let first: unknown = null;
  if (ring.has(version)) {
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(data.subarray(HEADER, HEADER + 12)) }, ring.aes(version), bs(data.subarray(HEADER + 12))));
    } catch (e) {
      first = e;
    }
  }
  if (ring.has(1)) {
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(data.subarray(0, 12)) }, ring.aes(1), bs(data.subarray(12))));
    } catch {
      /* weder neu noch alt lesbar */
    }
  }
  if (first) throw first;
  throw new MissingKeyError(version);
}

/** Undurchsichtige Dokument-ID für den Server: HMAC über „index“ bzw. „n:<Notiz-ID>“. Stabil, verrät die Notiz-ID nicht. */
export async function docIdFor(keys: { hmac: CryptoKey }, docKey: string): Promise<string> {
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
