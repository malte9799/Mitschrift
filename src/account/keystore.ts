import { openDB, type IDBPDatabase } from 'idb';
import { fromBase64Url, toBase64Url } from '@/sync/crypto';

/**
 * Schlüssel-Speicher dieses Geräts (IndexedDB `mitschrift-keys`), nie localStorage.
 * Ein zufälliger, nicht exportierbarer AES-Schlüssel („Geräteschlüssel“) liegt als `CryptoKey` in der Datenbank;
 * der Konto-Schlüssel und die zwischengespeicherten Bereichs-Geheimnisse liegen nur damit verschlüsselt dort.
 * Skripte auf der Seite können den Geräteschlüssel nicht auslesen, nur benutzen – das ist der Stand der Technik im Browser.
 */
const DB = 'mitschrift-keys';
let dbPromise: Promise<IDBPDatabase> | null = null;
const db = () => (dbPromise ??= openDB(DB, 1, { upgrade: (d) => void d.createObjectStore('kv') }));

const bs = (u: Uint8Array) => u as unknown as BufferSource;

async function deviceKey(): Promise<CryptoKey> {
  const d = await db();
  const have = (await d.get('kv', 'deviceKey')) as CryptoKey | undefined;
  if (have) return have;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  // Zwei Tabs gleichzeitig: der erste gewinnt.
  const tx = d.transaction('kv', 'readwrite');
  const existing = (await tx.store.get('deviceKey')) as CryptoKey | undefined;
  if (!existing) await tx.store.put(key, 'deviceKey');
  await tx.done;
  return existing ?? key;
}

async function put(name: string, bytes: Uint8Array) {
  const key = await deviceKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bs(new TextEncoder().encode(name)) }, key, bs(bytes)));
  await (await db()).put('kv', toBase64Url(new Uint8Array([...iv, ...ct])), name);
}

async function get(name: string): Promise<Uint8Array | null> {
  const stored = (await (await db()).get('kv', name)) as string | undefined;
  if (!stored) return null;
  try {
    const raw = fromBase64Url(stored);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(raw.subarray(0, 12)), additionalData: bs(new TextEncoder().encode(name)) }, await deviceKey(), bs(raw.subarray(12))));
  } catch {
    return null;
  }
}

export const saveAmk = (userId: string, amk: Uint8Array) => put(`amk:${userId}`, amk);
export const loadAmk = (userId: string) => get(`amk:${userId}`);

/** Zuletzt angemeldetes Konto – damit die App auch offline weiß, wessen Schlüssel gelten. */
export async function setLastUser(userId: string | null) {
  const d = await db();
  if (userId) await d.put('kv', userId, 'lastUser');
  else await d.delete('kv', 'lastUser');
}
export async function getLastUser(): Promise<string | null> {
  return ((await (await db()).get('kv', 'lastUser')) as string | undefined) ?? null;
}

export interface CachedRing {
  current: number;
  secrets: Record<number, string>;
}

/** Entschlüsselte Bereichs-Geheimnisse, lokal wieder verschlüsselt – damit der Sync ohne Netz startet. */
export async function saveRing(userId: string, spaceId: string, ring: CachedRing) {
  await put(`ring:${userId}:${spaceId}`, new TextEncoder().encode(JSON.stringify(ring)));
}
export async function loadRing(userId: string, spaceId: string): Promise<CachedRing | null> {
  const b = await get(`ring:${userId}:${spaceId}`);
  if (!b) return null;
  try {
    return JSON.parse(new TextDecoder().decode(b)) as CachedRing;
  } catch {
    return null;
  }
}

/** Abmelden: Konto-Schlüssel und Zwischenspeicher dieses Kontos von diesem Gerät entfernen. */
export async function forgetUser(userId: string) {
  const d = await db();
  const keys = (await d.getAllKeys('kv')) as string[];
  for (const k of keys) if (k === `amk:${userId}` || k.startsWith(`ring:${userId}:`)) await d.delete('kv', k);
  if ((await getLastUser()) === userId) await setLastUser(null);
}
