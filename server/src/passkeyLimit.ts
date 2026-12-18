/** Mengenbegrenzung für die Passkey-Anmeldung (Plugin `@better-auth/passkey`, Pfade unter `/api/auth/passkey/`). */

export interface PasskeyLimit {
  key: string;
  max: number;
  windowMs: number;
}

/**
 * Nur die Endpunkte, die ohne Sitzung funktionieren, brauchen eine IP-Grenze (die übrigen verlangen eine Sitzung):
 * - Challenge anfordern: legt je Aufruf eine Zeile in `verification` an.
 * - Antwort prüfen: Credential-IDs durchprobieren und Signaturprüfung (Rechenaufwand).
 * Bedingte Anmeldung im Browser fordert nur einmal je Öffnen des Dialogs eine Challenge an, die Grenzen sind also großzügig.
 */
export function passkeyLimit(req: Request): PasskeyLimit | null {
  const path = new URL(req.url).pathname;
  if (req.method === 'GET' && path === '/api/auth/passkey/generate-authenticate-options') return { key: 'passkey-opts', max: 30, windowMs: 10 * 60 * 1000 };
  if (req.method === 'POST' && path === '/api/auth/passkey/verify-authentication') return { key: 'passkey-verify', max: 20, windowMs: 10 * 60 * 1000 };
  return null;
}
