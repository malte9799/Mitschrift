import { isTauri } from '@/platform';
import { authClient } from './client';

/**
 * Passkeys zum **Anmelden** (Better-Auth-Plugin, Server prüft die Signatur). Getrennt von den Entsperr-Passkeys in `passkey.ts`
 * (WebAuthn PRF, verpacken den Konto-Schlüssel, der Server prüft dort nichts): ein bestehender Entsperr-Passkey taugt nicht zum Anmelden,
 * bis er zusätzlich als Anmelde-Passkey eingerichtet wurde. Nur im Browser; die Tauri-App kann kein WebAuthn.
 */
export interface SignInPasskey {
  id: string;
  name: string;
  createdAt: number;
}

/** WebAuthn ist da (anders als bei `passkeySupport` ohne PRF-Anforderung). Nie in der Tauri-App. */
export function signInPasskeySupported(): boolean {
  if (isTauri || typeof window === 'undefined') return false;
  return window.isSecureContext && 'PublicKeyCredential' in window && !!navigator.credentials?.get && !!navigator.credentials?.create;
}

/** Der Browser kann Passkeys im Eingabefeld vorschlagen (`autocomplete="… webauthn"`). */
export async function conditionalUiSupported(): Promise<boolean> {
  if (!signInPasskeySupported()) return false;
  try {
    return (await (PublicKeyCredential as unknown as { isConditionalMediationAvailable?: () => Promise<boolean> }).isConditionalMediationAvailable?.()) === true;
  } catch {
    return false;
  }
}

const MESSAGES: Record<string, string> = {
  AUTH_CANCELLED: 'Abgebrochen.',
  PASSKEY_NOT_FOUND: 'Dieser Passkey ist nicht als Anmelde-Passkey eingerichtet. Melde dich mit dem E-Mail-Code an und füge ihn in den Einstellungen hinzu.',
  CHALLENGE_NOT_FOUND: 'Die Anfrage ist abgelaufen. Bitte noch einmal versuchen.',
  SESSION_NOT_FRESH: 'Zur Sicherheit geht das nur kurz nach dem Anmelden (10 Minuten). Melde dich bitte ab, wieder an und füge den Passkey dann gleich hinzu.',
  PREVIOUSLY_REGISTERED: 'Dieser Passkey ist auf diesem Gerät schon als Anmelde-Passkey eingerichtet.',
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: 'Dieser Passkey ist auf diesem Gerät schon als Anmelde-Passkey eingerichtet.',
};

type ErrorLike = { code?: string; message?: string; status?: number } | null | undefined;

/** Text für die Oberfläche; `null` = Abbruch durch die Person (keine Fehlermeldung zeigen). */
export function passkeyErrorText(err: ErrorLike, fallback: string): string | null {
  if (!err) return fallback;
  if (err.code === 'AUTH_CANCELLED' || err.code === 'ERROR_CEREMONY_ABORTED' || err.code === 'REGISTRATION_CANCELLED') return null;
  if (err.status === 429) return 'Zu viele Versuche. Bitte warte etwas.';
  return (err.code && MESSAGES[err.code]) || err.message || fallback;
}

/**
 * Mit Passkey anmelden. `autoFill`: bedingte Oberfläche (wartet, bis die Person im Eingabefeld einen Passkey wählt).
 * `ok` = angemeldet; ohne `ok` ist `error` der Text für die Oberfläche, bei Abbruch durch die Person `null`.
 */
export async function signInWithPasskey(opts: { autoFill?: boolean } = {}): Promise<{ ok: boolean; error: string | null }> {
  const { error } = await authClient.signIn.passkey({ autoFill: opts.autoFill });
  if (!error) return { ok: true, error: null };
  return { ok: false, error: passkeyErrorText(error, 'Die Anmeldung mit Passkey hat nicht geklappt.') };
}

export async function listSignInPasskeys(): Promise<SignInPasskey[]> {
  const { data, error } = await authClient.passkey.listUserPasskeys();
  if (error || !data) throw new Error(error?.message || 'Die Passkeys konnten nicht geladen werden.');
  return data.map((p) => ({ id: p.id, name: p.name || 'Passkey', createdAt: new Date(p.createdAt ?? 0).getTime() }));
}

/** Neuen Anmelde-Passkey anlegen. Wirft `Error` mit Text; Abbruch wirft nichts und liefert `false`. */
export async function addSignInPasskey(name: string): Promise<boolean> {
  const { error } = await authClient.passkey.addPasskey({ name });
  if (!error) return true;
  const text = passkeyErrorText(error, 'Der Passkey konnte nicht hinzugefügt werden.');
  if (text === null) return false;
  throw new Error(text);
}

export async function deleteSignInPasskey(id: string): Promise<void> {
  const { error } = await authClient.passkey.deletePasskey({ id });
  if (error) throw new Error(error.message || 'Das Entfernen hat nicht geklappt.');
}
