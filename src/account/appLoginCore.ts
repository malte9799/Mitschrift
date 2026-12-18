import { PROD_ORIGIN } from '@/sync/transport';

/** Reine Hilfen der App-Anmeldung (ohne Netzwerk und Browser-Objekte, testbar). Ablauf: siehe `appLogin.ts`. */

/** Schemas der App (Release / Beta, siehe `plugins.deep-link` in tauri.conf.json und tauri.beta.conf.json). */
export const APP_SCHEMES = ['mitschrift', 'mitschrift-beta'] as const;
export type AppScheme = (typeof APP_SCHEMES)[number];

const b64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const makeVerifier = (): string => b64url(crypto.getRandomValues(new Uint8Array(32)));

export async function challengeOf(verifier: string): Promise<string> {
  return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** Seite, die der System-Browser öffnet: in der Produktion die Web-App, in Entwicklungs-Builds der lokale Vite-Server (`VITE_WEB_ORIGIN`). */
export function webOrigin(env: { DEV?: boolean; VITE_WEB_ORIGIN?: string } = import.meta.env): string {
  return env.DEV ? (env.VITE_WEB_ORIGIN || 'http://localhost:5190').replace(/\/+$/, '') : PROD_ORIGIN;
}

export function appLoginUrl(requestId: string, scheme: AppScheme, origin = webOrigin()): string {
  return `${origin}/app-login?r=${encodeURIComponent(requestId)}${scheme === 'mitschrift' ? '' : `&s=${scheme}`}`;
}

export const ID = /^[A-Za-z0-9_-]{22}$/;
const CODE = /^[A-Za-z0-9_-]{20,128}$/;

/**
 * Code aus einem Deep Link `<schema>://auth?r=<Anfrage>&code=<Code>` – nur, wenn die Anfrage zu diesem Versuch gehört
 * (andere Links werden ignoriert). Die Person darf auch nur den Code einfügen (`pasteCode`).
 */
export function codeFromLink(url: string, requestId: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!(APP_SCHEMES as readonly string[]).includes(u.protocol.slice(0, -1)) || u.hostname !== 'auth') return null;
  const code = u.searchParams.get('code') ?? '';
  return u.searchParams.get('r') === requestId && CODE.test(code) ? code : null;
}

/** Eingefügter Text: ganzer Link oder nur der Code. */
export function pasteCode(text: string, requestId: string): string | null {
  const t = text.trim();
  if (/^[a-z-]+:\/\//i.test(t)) return codeFromLink(t, requestId);
  return CODE.test(t) ? t : null;
}

