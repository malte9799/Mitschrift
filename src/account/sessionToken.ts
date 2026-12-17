import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '@/platform';

/**
 * Sitzungs-Token der Desktop-App (Bearer): liegt im Schlüsselbund des Systems (Rust-Befehle `secret_get`/`secret_set`),
 * nicht in localStorage. Der Zugriff ist asynchron, die Aufrufer brauchen ihn synchron – deshalb ein Speicher im Arbeitsspeicher,
 * der beim Start einmal aus dem Schlüsselbund gefüllt wird (`tokenReady()`). Altbestand aus localStorage wird einmal übernommen und dort gelöscht.
 * Im Browser gibt es kein Token: dort trägt das HttpOnly-Cookie die Anmeldung.
 */
export const KEYCHAIN_NAME = 'mitschrift-sync-session';
export const LEGACY_KEY = 'mitschrift:auth-token';

let token: string | null = null;

const legacy = (): string | null => {
  try {
    return localStorage.getItem(LEGACY_KEY);
  } catch {
    return null;
  }
};
const dropLegacy = () => {
  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* egal */
  }
};

async function load(): Promise<void> {
  if (!isTauri) return;
  const old = legacy();
  try {
    const stored = await invoke<string | null>('secret_get', { name: KEYCHAIN_NAME });
    if (stored) token = stored;
    else if (old) {
      // Einmalige Übernahme: erst im Schlüsselbund sichern, dann aus localStorage löschen.
      await invoke<void>('secret_set', { name: KEYCHAIN_NAME, value: old });
      token = old;
    }
    if (old) dropLegacy();
  } catch (e) {
    // Schlüsselbund nicht erreichbar: App startet trotzdem (ohne Anmeldung); Altbestand bleibt für den nächsten Start liegen.
    console.warn('Mitschrift: Schlüsselbund nicht lesbar', e);
    token ??= old;
  }
}

/** Erfüllt, sobald das Token aus dem Schlüsselbund geladen ist; schlägt nie fehl und blockiert den Start nicht. */
let ready: Promise<void> = load();
export const tokenReady = (): Promise<void> => ready;

export const getToken = (): string | null => (isTauri ? token : null);

/** Token ablegen (nach der Kopplung oder Anmeldung). */
export async function storeToken(value: string): Promise<void> {
  if (!isTauri) return;
  token = value;
  dropLegacy();
  try {
    await invoke<void>('secret_set', { name: KEYCHAIN_NAME, value });
  } catch (e) {
    console.warn('Mitschrift: Token nicht im Schlüsselbund gespeichert (gilt bis zum Beenden)', e);
  }
}

/** Abmelden/Konto löschen: Token aus Arbeitsspeicher, Schlüsselbund und (Altbestand) localStorage entfernen. */
export async function clearToken(): Promise<void> {
  token = null;
  dropLegacy();
  if (!isTauri) return;
  try {
    await invoke<void>('secret_set', { name: KEYCHAIN_NAME, value: '' });
  } catch (e) {
    console.warn('Mitschrift: Token nicht aus dem Schlüsselbund entfernt', e);
  }
}

/** Nur für Tests: Zustand neu aus dem Schlüsselbund laden. */
export function reloadTokenForTests() {
  token = null;
  ready = load();
  return ready;
}
