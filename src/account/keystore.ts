import { invoke } from '@tauri-apps/api/core';
import { openDB, type IDBPDatabase } from 'idb';
import { isTauri } from '@/platform';
import { fromBase64Url, toBase64Url } from '@/sync/crypto';

/**
 * Schlüssel-Speicher dieses Geräts (IndexedDB `mitschrift-keys`), nie localStorage.
 * Ein zufälliger, nicht exportierbarer AES-Schlüssel („Geräteschlüssel“) liegt als `CryptoKey` in der Datenbank;
 * der Konto-Schlüssel und die zwischengespeicherten Bereichs-Geheimnisse liegen nur damit verschlüsselt dort.
 * Skripte auf der Seite können den Geräteschlüssel nicht auslesen, nur benutzen – das ist der Stand der Technik im Browser.
 *
 * Ausnahme Mac-App: WebKit verpackt jeden gespeicherten `CryptoKey` mit einem Schlüssel im Schlüsselbund, und ohne
 * Apple-Team-ID gilt „Immer erlauben“ dort nur für genau einen Build – nach jedem Update fragte macOS wieder nach dem
 * Passwort. Deshalb liegt der Geräteschlüssel dort als Bytes in der geschützten Datei der App (`secret_get`/`secret_set`)
 * und wird nur im Arbeitsspeicher zu einem `CryptoKey`.
 */
const DB = 'mitschrift-keys';
let dbPromise: Promise<IDBPDatabase> | null = null;
const db = () => (dbPromise ??= openDB(DB, 1, { upgrade: (d) => void d.createObjectStore('kv') }));

const bs = (u: Uint8Array) => u as unknown as BufferSource;

/**
 * Zugriff auf den Geräteschlüssel, für die Anzeige in der App. Auf macOS fragt das System beim einmaligen Umzug aus dem
 * Schlüsselbund noch nach dem Passwort – mit einem Dialog, dessen Text die App nicht ändern kann. Dauert der Zugriff,
 * zeigt die App einen Hinweis; wird er verweigert, eine Warnung.
 */
export type KeychainStatus = 'ok' | 'waiting' | 'denied';
let keychainStatus: KeychainStatus = 'ok';
const listeners = new Set<() => void>();
const setKeychainStatus = (s: KeychainStatus) => {
  if (s === keychainStatus) return;
  keychainStatus = s;
  for (const l of listeners) l();
};
export const getKeychainStatus = () => keychainStatus;
export function subscribeKeychainStatus(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** Der Geräteschlüssel ist vorhanden, lässt sich aber gerade nicht benutzen (z. B. Schlüsselbund-Zugriff verweigert). */
export class KeystoreUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('Der Schlüssel dieses Geräts ist gerade nicht verfügbar.', { cause });
    this.name = 'KeystoreUnavailableError';
  }
}

let cachedKey: Promise<CryptoKey> | null = null;

function deviceKey(): Promise<CryptoKey> {
  cachedKey ??= loadDeviceKey().catch((e) => {
    cachedKey = null; // Beim nächsten Zugriff erneut versuchen (macOS fragt dann noch einmal).
    throw e;
  });
  return cachedKey;
}

/** Mac-App (nicht iPad, das sich auch als „Mac“ meldet). */
const keyInFile = () => isTauri && /Mac/i.test(navigator.platform) && !(navigator.maxTouchPoints > 1);

const FILE_KEY = 'device-key';

const importDeviceKey = (raw: Uint8Array) => crypto.subtle.importKey('raw', bs(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);

async function readFileKey(): Promise<CryptoKey | null> {
  const stored = await invoke<string | null>('secret_get', { name: FILE_KEY });
  return stored ? importDeviceKey(fromBase64Url(stored)) : null;
}

/** Neuen Schlüssel erst sichern, dann benutzen. */
async function createFileKey(): Promise<CryptoKey> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  await invoke<void>('secret_set', { name: FILE_KEY, value: toBase64Url(raw) });
  return importDeviceKey(raw);
}

const aad = (name: string) => bs(new TextEncoder().encode(name));

async function seal(key: CryptoKey, name: string, bytes: Uint8Array): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(name) }, key, bs(bytes)));
  return toBase64Url(new Uint8Array([...iv, ...ct]));
}

async function unseal(key: CryptoKey, name: string, stored: string): Promise<Uint8Array | null> {
  try {
    const raw = fromBase64Url(stored);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(raw.subarray(0, 12)), additionalData: aad(name) }, key, bs(raw.subarray(12))));
  } catch {
    return null;
  }
}

/**
 * Einmaliger Umzug: alle Einträge mit dem neuen Schlüssel neu verschlüsseln und den alten in **einer** Transaktion
 * löschen. Bricht vorher etwas ab, bleibt alles beim Alten und der nächste Zugriff versucht es erneut. Was sich mit dem
 * geladenen alten Schlüssel nicht lesen lässt, war schon unbrauchbar und bleibt, wie es ist.
 */
async function moveToFileKey(d: IDBPDatabase, old: CryptoKey): Promise<CryptoKey> {
  const key = (await readFileKey()) ?? (await createFileKey());
  const names = ((await d.getAllKeys('kv')) as string[]).filter((n) => n.startsWith('amk:') || n.startsWith('ring:'));
  const moved: [string, string][] = [];
  for (const name of names) {
    const bytes = await unseal(old, name, (await d.get('kv', name)) as string);
    if (bytes) moved.push([name, await seal(key, name, bytes)]);
  }
  const tx = d.transaction('kv', 'readwrite');
  for (const [name, value] of moved) if ((await tx.store.getKey(name)) !== undefined) await tx.store.put(value, name);
  await tx.store.delete('deviceKey');
  await tx.done;
  return key;
}

/** Den alten, in der Datenbank gespeicherten Schlüssel lesen; meldet Warten und Verweigern an die Oberfläche. */
async function withStatus<T>(access: () => Promise<T>): Promise<T> {
  const slow = setTimeout(() => setKeychainStatus('waiting'), 800);
  try {
    const result = await access();
    setKeychainStatus('ok');
    return result;
  } catch (e) {
    setKeychainStatus('denied');
    throw e instanceof KeystoreUnavailableError ? e : new KeystoreUnavailableError(e);
  } finally {
    clearTimeout(slow);
  }
}

async function loadDeviceKey(): Promise<CryptoKey> {
  const d = await db();
  // Nur der Schlüssel des Eintrags – das liest den Wert nicht und braucht daher den Schlüsselbund nicht.
  const exists = (await d.getKey('kv', 'deviceKey')) !== undefined;
  if (exists) {
    return withStatus(async () => {
      const have = (await d.get('kv', 'deviceKey')) as CryptoKey | undefined;
      // Vorhanden, aber nicht lesbar: nie durch einen neuen Schlüssel ersetzen – sonst wären alle damit verschlüsselten
      // Einträge (Konto-Schlüssel, Bereichs-Geheimnisse) für immer verloren.
      if (!have) throw new KeystoreUnavailableError();
      return keyInFile() ? moveToFileKey(d, have) : have;
    });
  }
  if (keyInFile()) return withStatus(async () => (await readFileKey()) ?? createFileKey());
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  // Zwei Tabs gleichzeitig: der erste gewinnt.
  const tx = d.transaction('kv', 'readwrite');
  const existing = (await tx.store.get('deviceKey')) as CryptoKey | undefined;
  if (!existing) await tx.store.put(key, 'deviceKey');
  await tx.done;
  return existing ?? key;
}

async function put(name: string, bytes: Uint8Array) {
  const value = await seal(await deviceKey(), name, bytes);
  await (await db()).put('kv', value, name);
}

async function get(name: string): Promise<Uint8Array | null> {
  const d = await db();
  if ((await d.getKey('kv', name)) === undefined) return null;
  // Erst den Schlüssel holen, dann den Wert lesen: der Umzug verschlüsselt die Einträge neu.
  // Ist der Geräteschlüssel nicht verfügbar, den Fehler weitergeben: „nichts gespeichert“ würde die App fälschlich sperren.
  const key = await deviceKey();
  const stored = (await d.get('kv', name)) as string | undefined;
  return stored ? unseal(key, name, stored) : null;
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
