import { emailOTPClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { isTauri } from '@/platform';
import { apiBase } from '@/sync/transport';

/**
 * Anmeldung gegen den Sync-Server (`/api/auth/*`, Better Auth).
 * Web: HttpOnly-Cookie auf demselben Origin. Tauri: Cookies gehen vom `tauri://`-Origin aus nicht zuverlässig,
 * deshalb Bearer-Token (der Server schickt ihn als `set-auth-token`), abgelegt im lokalen Speicher der App.
 * TODO: Token im Schlüsselbund des Systems ablegen (Keychain) statt im lokalen Speicher.
 */
const TOKEN_KEY = 'mitschrift:auth-token';

export const apiOrigin = apiBase(isTauri).http || location.origin;

export function getToken(): string | null {
  if (!isTauri) return null;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Bearer-Token der App ablegen (nach der Kopplung; sonst setzt der Anmelde-Aufruf ihn selbst). */
export function storeToken(token: string) {
  if (isTauri) localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* egal */
  }
}

/** Header für eigene API-Aufrufe (nur in der App nötig; im Browser trägt das Cookie die Anmeldung). */
export function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export const authClient = createAuthClient({
  baseURL: apiOrigin,
  plugins: [emailOTPClient()],
  fetchOptions: isTauri
    ? {
        auth: { type: 'Bearer', token: () => getToken() ?? '' },
        onSuccess(ctx) {
          const token = ctx.response.headers.get('set-auth-token');
          if (token) localStorage.setItem(TOKEN_KEY, token);
        },
      }
    : undefined,
});

/** Aufruf der eigenen API (nicht Better Auth) mit Anmeldung; wirft bei Fehlern `ApiError`. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${apiOrigin}${path}`, {
    method,
    credentials: 'include',
    headers: { ...authHeaders(), ...extraHeaders, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let message = res.status === 401 ? 'Bitte anmelden.' : `Server: ${res.status}`;
    try {
      const j = (await res.clone().json()) as { error?: string };
      if (j.error) message = j.error;
    } catch {
      /* kein JSON */
    }
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}
