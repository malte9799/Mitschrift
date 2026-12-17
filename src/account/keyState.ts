import { useSyncExternalStore } from 'react';
import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import {
  formatRecoveryKey,
  generateAmk,
  generateKeyPair,
  generateRecoveryKey,
  parseRecoveryKey,
  publicKeyOf,
  unwrapAmk,
  unwrapPrivateKey,
  wrapAmk,
  wrapPrivateKey,
} from '@/sync/keys';
import { betaEnabled } from '@/sync/beta';
import { ApiError, api } from './client';
import { KeystoreUnavailableError, forgetUser, getLastUser, loadAmk, saveAmk, setLastUser } from './keystore';
import { currentUser } from './useSession';

/**
 * Verschlüsselungs-Zustand dieses Geräts nach der Anmeldung:
 * `setup` – das Konto hat noch keine Schlüssel · `locked` – Schlüssel gibt es, aber dieses Gerät kennt den Konto-Schlüssel nicht
 * (Sync bleibt aus) · `ready` – entsperrt.
 */
export type KeyState = 'unknown' | 'signed-out' | 'setup' | 'locked' | 'ready';

let state: KeyState = 'unknown';
let userId: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function set(next: KeyState, user: string | null = userId) {
  if (next === state && user === userId) return;
  state = next;
  userId = user;
  emit();
}

export const getKeyState = () => state;
export const keyUserId = () => userId;
export function useKeyState(): KeyState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => state,
  );
}

interface ServerKeys {
  publicKey: string;
  encPrivateKey: string;
  wrappedAmkRecovery: string;
}

async function fetchServerKeys(): Promise<ServerKeys | null> {
  try {
    return await api<ServerKeys>('GET', '/api/account/keys');
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

let refreshing: Promise<KeyState> | null = null;

/** Zustand neu bestimmen (nach Anmeldung, Abmeldung, Entsperren). Offline zählt das zuletzt bekannte Konto. */
export function refreshKeyState(): Promise<KeyState> {
  if (!betaEnabled()) return Promise.resolve('signed-out');
  refreshing ??= doRefresh().finally(() => (refreshing = null));
  return refreshing;
}

async function doRefresh(): Promise<KeyState> {
  let user: string | null = null;
  let offline = false;
  try {
    user = (await currentUser())?.id ?? null;
  } catch {
    offline = true;
  }
  if (offline) user = await getLastUser();
  if (!user) {
    set('signed-out', null);
    return state;
  }
  let amk: Uint8Array | null;
  try {
    amk = await loadAmk(user);
  } catch (e) {
    // Schlüsselbund verweigert (macOS): nicht „gesperrt“ melden – der Konto-Schlüssel ist ja da, nur gerade nicht lesbar.
    // Zustand bleibt offen, der Sync startet nicht; die App zeigt dazu eine Warnung (KeychainBanner).
    if (e instanceof KeystoreUnavailableError) {
      set('unknown', user);
      return state;
    }
    throw e;
  }
  if (amk) {
    await setLastUser(user);
    set('ready', user);
    return state;
  }
  if (offline) {
    set('locked', user);
    return state;
  }
  try {
    set((await fetchServerKeys()) ? 'locked' : 'setup', user);
  } catch {
    set('locked', user);
  }
  return state;
}

// ---- Einrichten ------------------------------------------------------------------------------------------------------

export interface PendingSetup {
  userId: string;
  /** Wiederherstellungsschlüssel, lesbar (`XXXX-XXXX-…`). Wird nur hier angezeigt. */
  recovery: string;
  amk: Uint8Array;
  recoveryBytes: Uint8Array;
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

/** Schlüssel erzeugen (noch nichts gespeichert). Erst `finishSetup` lädt sie hoch – nachdem der Nutzer den Schlüssel gesichert hat. */
export async function prepareSetup(): Promise<PendingSetup> {
  const u = await currentUser();
  if (!u) throw new ApiError(401, 'Bitte anmelden.');
  const recoveryBytes = generateRecoveryKey();
  const kp = generateKeyPair();
  return { userId: u.id, recovery: formatRecoveryKey(recoveryBytes), amk: generateAmk(), recoveryBytes, privateKey: kp.privateKey, publicKey: kp.publicKey };
}

export async function finishSetup(p: PendingSetup): Promise<void> {
  await api('PUT', '/api/account/keys', {
    publicKey: toBase64Url(p.publicKey),
    encPrivateKey: toBase64Url(await wrapPrivateKey(p.amk, p.privateKey, p.userId)),
    wrappedAmkRecovery: toBase64Url(await wrapAmk(p.amk, p.recoveryBytes, p.userId)),
  });
  await saveAmk(p.userId, p.amk);
  await setLastUser(p.userId);
  cache = { userId: p.userId, privateKey: p.privateKey, publicKey: p.publicKey };
  set('ready', p.userId);
}

// ---- Entsperren --------------------------------------------------------------------------------------------------------

/** Mit dem Wiederherstellungsschlüssel entsperren; `false`, wenn er nicht passt. */
export async function unlockWithRecovery(text: string): Promise<boolean> {
  const bytes = parseRecoveryKey(text);
  const u = await currentUser();
  if (!bytes || !u) return false;
  const keys = await fetchServerKeys();
  if (!keys) return false;
  try {
    const amk = await unwrapAmk(fromBase64Url(keys.wrappedAmkRecovery), bytes, u.id);
    await unlockWithAmk(u.id, amk);
    return true;
  } catch {
    return false;
  }
}

/** Konto-Schlüssel von einem anderen Gerät (Kopplung) übernehmen. */
export async function unlockWithAmk(user: string, amk: Uint8Array): Promise<void> {
  await saveAmk(user, amk);
  await setLastUser(user);
  cache = null;
  set('ready', user);
}

// ---- Schlüssel benutzen ------------------------------------------------------------------------------------------------

let cache: { userId: string; privateKey: Uint8Array; publicKey: Uint8Array } | null = null;

/** Privater und öffentlicher Schlüssel des Kontos (nur wenn entsperrt). Der private Schlüssel bleibt im Speicher. */
export async function accountKeyPair(): Promise<{ privateKey: Uint8Array; publicKey: Uint8Array }> {
  const u = userId ?? (await currentUser())?.id;
  if (!u) throw new ApiError(401, 'Bitte anmelden.');
  if (cache?.userId === u) return cache;
  const amk = await loadAmk(u);
  if (!amk) throw new Error('Dieses Gerät ist gesperrt.');
  const keys = await fetchServerKeys();
  if (!keys) throw new Error('Noch keine Verschlüsselung eingerichtet.');
  const privateKey = await unwrapPrivateKey(amk, fromBase64Url(keys.encPrivateKey), u);
  const publicKey = publicKeyOf(privateKey);
  if (toBase64Url(publicKey) !== keys.publicKey) throw new Error('Der öffentliche Schlüssel passt nicht zum privaten.');
  cache = { userId: u, privateKey, publicKey };
  return cache;
}

/** Konto-Schlüssel (Rohbytes) kurz herausgeben, z. B. um ihn einem neuen Gerät zu übergeben. */
export async function exportAmk(): Promise<Uint8Array> {
  const u = userId ?? (await currentUser())?.id;
  const amk = u ? await loadAmk(u) : null;
  if (!amk) throw new Error('Dieses Gerät ist gesperrt.');
  return amk;
}

/** Neuen Wiederherstellungsschlüssel erzeugen: der Konto-Schlüssel wird neu verpackt, der alte Schlüssel ist ungültig. Gibt den neuen zurück. */
export async function regenerateRecoveryKey(): Promise<{ recovery: string; commit: () => Promise<void> }> {
  const u = (await currentUser())?.id;
  if (!u) throw new ApiError(401, 'Bitte anmelden.');
  const amk = await exportAmk();
  const bytes = generateRecoveryKey();
  const wrapped = toBase64Url(await wrapAmk(amk, bytes, u));
  return { recovery: formatRecoveryKey(bytes), commit: () => api('PUT', '/api/account/keys/recovery', { wrappedAmkRecovery: wrapped }).then(() => undefined) };
}

/** Beim Abmelden: Schlüssel dieses Kontos von diesem Gerät entfernen. */
export async function forgetKeys() {
  const u = userId ?? (await getLastUser());
  cache = null;
  if (u) await forgetUser(u);
  set('signed-out', null);
}
