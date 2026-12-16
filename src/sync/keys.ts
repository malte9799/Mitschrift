/**
 * Konto- und Bereichs-Schlüssel (Phase 2). Reine Funktionen, ohne Netzwerk und Speicher.
 *
 * - Konto-Schlüssel (AMK): 32 Zufallsbytes. Er verschlüsselt den privaten X25519-Schlüssel des Kontos.
 * - Wiederherstellungsschlüssel: 32 Zufallsbytes, für Menschen als Base32 in Vierergruppen. Er verpackt den AMK.
 * - „Versiegeln“ (Sealed Box): für einen öffentlichen Schlüssel verpacken – kurzlebiges X25519-Paar, ECDH, HKDF, AES-GCM.
 *   Damit gelangen Bereichs-Geheimnisse zu Mitgliedern und der AMK zu einem neuen Gerät (Kopplung).
 * - Einladungs-Nachweis: HMAC(Einladungs-Geheimnis, öffentlicher Schlüssel) – ein Server, der einen eigenen Schlüssel
 *   unterschiebt, kann ihn nicht bilden.
 * X25519 kommt aus @noble/curves (WebCrypto kennt es nicht überall, z. B. WebKitGTK in der Linux-App), der Rest aus WebCrypto.
 */
import { x25519 } from '@noble/curves/ed25519.js';
import { fromBase64Url, toBase64Url } from './crypto';

const bs = (u: Uint8Array) => u as unknown as BufferSource;
const enc = new TextEncoder();

export interface KeyPair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

export const randomBytes = (n = 32) => crypto.getRandomValues(new Uint8Array(n));

export function generateKeyPair(): KeyPair {
  const privateKey = randomBytes(32);
  return { privateKey, publicKey: x25519.getPublicKey(privateKey) };
}

export const publicKeyOf = (privateKey: Uint8Array) => x25519.getPublicKey(privateKey);

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}

async function aesKey(raw: Uint8Array, salt: Uint8Array, info: string, usage: KeyUsage[]): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', bs(raw), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bs(salt), info: bs(enc.encode(info)) }, base, { name: 'AES-GCM', length: 256 }, false, usage);
}

/** AES-GCM mit einem aus `raw` abgeleiteten Schlüssel; Ergebnis: IV (12) + Chiffretext. `aad` bindet den Zweck an den Inhalt. */
export async function sealWithSecret(raw: Uint8Array, info: string, plain: Uint8Array, aad: string): Promise<Uint8Array> {
  const key = await aesKey(raw, new Uint8Array(0), info, ['encrypt']);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bs(enc.encode(aad)) }, key, bs(plain)));
  return concat(iv, ct);
}

export async function openWithSecret(raw: Uint8Array, info: string, data: Uint8Array, aad: string): Promise<Uint8Array> {
  if (data.length < 13 + 16) throw new Error('Daten zu kurz');
  const key = await aesKey(raw, new Uint8Array(0), info, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(data.subarray(0, 12)), additionalData: bs(enc.encode(aad)) }, key, bs(data.subarray(12))));
}

// ---- Sealed Box ------------------------------------------------------------------------------------------------------

/** Für `recipient` verpacken: nur der Besitzer des privaten Schlüssels kann es öffnen. Ergebnis: kurzlebiger Public Key (32) + IV + Chiffretext. */
export async function seal(recipient: Uint8Array, plain: Uint8Array, aad: string): Promise<Uint8Array> {
  const eph = generateKeyPair();
  const shared = x25519.getSharedSecret(eph.privateKey, recipient);
  const key = await aesKey(shared, concat(eph.publicKey, recipient), 'mitschrift/seal', ['encrypt']);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bs(enc.encode(aad)) }, key, bs(plain)));
  return concat(eph.publicKey, iv, ct);
}

export async function openSealed(privateKey: Uint8Array, sealed: Uint8Array, aad: string): Promise<Uint8Array> {
  if (sealed.length < 32 + 12 + 16) throw new Error('Daten zu kurz');
  const eph = sealed.subarray(0, 32);
  const shared = x25519.getSharedSecret(privateKey, eph);
  const key = await aesKey(shared, concat(eph, publicKeyOf(privateKey)), 'mitschrift/seal', ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(sealed.subarray(32, 44)), additionalData: bs(enc.encode(aad)) }, key, bs(sealed.subarray(44))));
}

// ---- Wiederherstellungsschlüssel ---------------------------------------------------------------------------------------

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 32 Byte → 52 Zeichen Base32 in Vierergruppen: `XXXX-XXXX-…` (13 Gruppen). */
export function formatRecoveryKey(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

/** Liest einen eingetippten Schlüssel (Groß-/Kleinschreibung, Bindestriche und Leerzeichen egal); `null`, wenn er nicht passt. */
export function parseRecoveryKey(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (clean.length !== 52 || /[^A-Z2-7]/.test(clean)) return null;
  const out = new Uint8Array(32);
  let bits = 0;
  let value = 0;
  let n = 0;
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8 && n < 32) {
      out[n++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return out;
}

export const generateRecoveryKey = () => randomBytes(32);
export const generateAmk = () => randomBytes(32);

const amkAad = (userId: string) => `amk:${userId}`;

/** Konto-Schlüssel mit dem Wiederherstellungsschlüssel verpacken. */
export function wrapAmk(amk: Uint8Array, recovery: Uint8Array, userId: string): Promise<Uint8Array> {
  return sealWithSecret(recovery, 'mitschrift/recovery', amk, amkAad(userId));
}

/** Wirft bei falschem Wiederherstellungsschlüssel. */
export function unwrapAmk(wrapped: Uint8Array, recovery: Uint8Array, userId: string): Promise<Uint8Array> {
  return openWithSecret(recovery, 'mitschrift/recovery', wrapped, amkAad(userId));
}

export function wrapPrivateKey(amk: Uint8Array, privateKey: Uint8Array, userId: string): Promise<Uint8Array> {
  return sealWithSecret(amk, 'mitschrift/account-private', privateKey, `priv:${userId}`);
}

export function unwrapPrivateKey(amk: Uint8Array, wrapped: Uint8Array, userId: string): Promise<Uint8Array> {
  return openWithSecret(amk, 'mitschrift/account-private', wrapped, `priv:${userId}`);
}

// ---- Bereichs-Geheimnis für Mitglieder ----------------------------------------------------------------------------------

const spaceAad = (spaceId: string, version: number) => `space:${spaceId}:v${version}`;

/** Bereichs-Geheimnis (base64url) für den öffentlichen Schlüssel eines Mitglieds verpacken (base64url). */
export async function wrapSpaceSecret(recipient: Uint8Array, secret: string, spaceId: string, version: number): Promise<string> {
  return toBase64Url(await seal(recipient, fromBase64Url(secret), spaceAad(spaceId, version)));
}

export async function unwrapSpaceSecret(privateKey: Uint8Array, wrapped: string, spaceId: string, version: number): Promise<string> {
  return toBase64Url(await openSealed(privateKey, fromBase64Url(wrapped), spaceAad(spaceId, version)));
}

// ---- Einladung ------------------------------------------------------------------------------------------------------

async function hmacKey(secret: Uint8Array, usage: KeyUsage[]) {
  return crypto.subtle.importKey('raw', bs(secret), { name: 'HMAC', hash: 'SHA-256' }, false, usage);
}

/** Nachweis des Eingeladenen: HMAC(Einladungs-Geheimnis, öffentlicher Schlüssel). */
export async function inviteProof(inviteSecret: Uint8Array, publicKey: Uint8Array): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(inviteSecret, ['sign']), bs(publicKey))));
}

/** Prüft den Nachweis (zeitkonstant). Ein vom Server untergeschobener Schlüssel besteht ihn nicht. */
export async function verifyInviteProof(inviteSecret: Uint8Array, publicKey: Uint8Array, proof: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify('HMAC', await hmacKey(inviteSecret, ['verify']), bs(fromBase64Url(proof)), bs(publicKey));
  } catch {
    return false;
  }
}

// ---- Kopplung ------------------------------------------------------------------------------------------------------

/**
 * Sechsstelliger Abgleichscode (`123 456`) aus beiden öffentlichen Schlüsseln – auf beiden Bildschirmen derselbe, sonst abbrechen.
 * Gilt für die QR-Kopplung und die Freigabe auf einem anderen Gerät.
 */
export async function pairingCode(a: Uint8Array, b: Uint8Array): Promise<string> {
  const [x, y] = [a, b].sort((p, q) => toBase64Url(p).localeCompare(toBase64Url(q)));
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bs(concat(enc.encode('mitschrift/check-code/v2'), x, y))));
  const n = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0;
  const d = String(n % 1_000_000).padStart(6, '0');
  return `${d.slice(0, 3)} ${d.slice(3)}`;
}

// ---- Entsperren mit Passkey (WebAuthn PRF) -------------------------------------------------------------------------------

const passkeyAad = (userId: string, credentialId: string) => `passkey:${userId}:${credentialId}`;

/** Konto-Schlüssel mit der PRF-Ausgabe eines Passkeys verpacken (HKDF → AES-GCM). Der Server sieht nur das Ergebnis. */
export function wrapAmkWithPasskey(amk: Uint8Array, prfOutput: Uint8Array, userId: string, credentialId: string): Promise<Uint8Array> {
  return sealWithSecret(prfOutput, 'mitschrift/passkey', amk, passkeyAad(userId, credentialId));
}

/** Wirft bei falscher PRF-Ausgabe (anderer Passkey, anderer Salt, anderes Konto). */
export function unwrapAmkWithPasskey(wrapped: Uint8Array, prfOutput: Uint8Array, userId: string, credentialId: string): Promise<Uint8Array> {
  return openWithSecret(prfOutput, 'mitschrift/passkey', wrapped, passkeyAad(userId, credentialId));
}

/** Findet den Wiederherstellungsschlüssel in einer Textdatei (z. B. der gesicherten `.txt`); `null`, wenn keiner darin steht. */
export function extractRecoveryKey(text: string): string | null {
  const m = /(?:[A-Za-z2-7]{4}-){12}[A-Za-z2-7]{4}/.exec(text);
  return m && parseRecoveryKey(m[0]) ? m[0] : null;
}
