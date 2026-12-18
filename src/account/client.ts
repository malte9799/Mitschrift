import { passkeyClient } from '@better-auth/passkey/client';
import { emailOTPClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { isTauri } from '@/platform';
import { apiBase } from '@/sync/transport';
import { makeGatedFetch } from './sessionGate';
import { clearToken, getToken, storeToken, tokenReady } from './sessionToken';

/**
 * Anmeldung gegen den Sync-Server (`/api/auth/*`, Better Auth).
 * Web: HttpOnly-Cookie auf demselben Origin. Tauri: Cookies gehen vom `tauri://`-Origin aus nicht zuverlässig,
 * deshalb Bearer-Token (der Server schickt ihn als `set-auth-token`), abgelegt im Schlüsselbund des Systems (siehe `sessionToken.ts`).
 */
export { clearToken, getToken, storeToken, tokenReady };

export const apiOrigin = apiBase(isTauri).http || location.origin;

/** Header für eigene API-Aufrufe (nur in der App nötig; im Browser trägt das Cookie die Anmeldung). */
export function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export const authClient = createAuthClient({
  baseURL: apiOrigin,
  // passkeyClient: Anmelden mit Passkey (nur Web, siehe signInPasskey.ts); die App ruft es nie auf.
  plugins: [emailOTPClient(), passkeyClient()],
  fetchOptions: isTauri
    ? {
        customFetchImpl: makeGatedFetch(),
        auth: { type: 'Bearer', token: async () => (await tokenReady(), getToken() ?? '') },
        onSuccess(ctx) {
          const token = ctx.response.headers.get('set-auth-token');
          if (token) void storeToken(token);
        },
      }
    : { customFetchImpl: makeGatedFetch() },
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
  await tokenReady();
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
