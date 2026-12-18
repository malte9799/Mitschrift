import { isTauri } from '@/platform';
import { getToken, tokenReady } from './sessionToken';

/**
 * Mitschrift arbeitet lokal zuerst: Wer nie ein Konto angelegt hat, soll beim Start keine Anfrage an den Server schicken.
 * Die Sitzung wird deshalb nur abgefragt, wenn es einen Grund gibt, dass es eine gibt:
 * - App: ein Token liegt im Schlüsselbund (siehe sessionToken.ts).
 * - Web: ein unkritischer Marker in localStorage (kein Token, nur „hier war einmal eine Anmeldung“), oder die Adresse gehört zu einem Anmelde-Ablauf,
 *   oder der Nutzer hat selbst den Anmelde-Dialog bzw. die Konto-Einstellungen geöffnet (`allowSessionQuery`).
 */
export const MARKER_KEY = 'mitschrift:has-account';
/** Früherer Sync-Schalter: wer ihn hatte, war meist angemeldet – zählt einmalig als Marker (Migration, bevor `cleanupLegacyBeta` ihn löscht). */
export const LEGACY_BETA_KEY = 'mitschrift:beta-sync';

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
type Loc = Pick<Location, 'pathname' | 'search' | 'hash'>;

const store = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};
const here = (): Loc => (typeof location === 'undefined' ? { pathname: '/', search: '', hash: '' } : location);

export function hasAccountMarker(s: Store | null = store()): boolean {
  try {
    return s?.getItem(MARKER_KEY) === '1';
  } catch {
    return false;
  }
}
export function setAccountMarker(s: Store | null = store()) {
  try {
    s?.setItem(MARKER_KEY, '1');
  } catch {
    /* Speicher gesperrt: dann bleibt es bei Abfragen über die Adresse */
  }
}
export function clearAccountMarker(s: Store | null = store()) {
  try {
    s?.removeItem(MARKER_KEY);
  } catch {
    /* egal */
  }
}

/** Beim Start vor `cleanupLegacyBeta()`: den alten Schalter als Marker übernehmen, damit bisher Angemeldete nicht abgemeldet wirken. */
export function migrateLegacyMarker(s: Store | null = store()) {
  try {
    if (s?.getItem(LEGACY_BETA_KEY) === '1') setAccountMarker(s);
  } catch {
    /* egal */
  }
}

/** Gehört die Adresse zu einem Anmelde-Ablauf (Rückkehr von Anbieter/Checkout, Kopplung, App-Anmeldung, Einladung)? */
export function isAuthFlowUrl(loc: Loc = here()): boolean {
  const p = loc.pathname.replace(/\/+$/, '');
  if (/\/(koppeln|app-login)$/.test(p)) return true;
  if (loc.hash.startsWith('#sync=')) return true;
  const q = new URLSearchParams(loc.search);
  // `abo=ok`: Rückkehr vom Checkout; `code`/`state`/`error`: Rückkehr vom Anmelde-Anbieter (OAuth).
  return q.get('abo') === 'ok' || q.has('code') || q.has('error');
}

let allowed = false;
/** Der Nutzer will sich anmelden oder öffnet die Konto-Einstellungen: ab jetzt darf die Sitzung abgefragt werden. */
export function allowSessionQuery() {
  allowed = true;
}
/** Nur für Tests. */
export function resetSessionGateForTests() {
  allowed = false;
}

export function shouldQuerySession(s: Store | null = store(), loc: Loc = here(), tauri: boolean = isTauri, token: string | null = getToken()): boolean {
  if (tauri) return !!token || allowed;
  return allowed || hasAccountMarker(s) || isAuthFlowUrl(loc);
}

const SIGN_IN_PATH = /\/(sign-in\/|sign-up\/|email-otp\/verify|email-otp\/sign-in|passkey\/verify-authentication|passkey\/verify-registration|callback\/|magic-link\/verify)/;
const SIGN_OUT_PATH = /\/(sign-out|delete-user)(\?|$)/;
const SESSION_PATH = /\/get-session(\?|$)/;

/** Merkt sich anhand erfolgreicher Auth-Antworten, ob es ein Konto gibt (Web; in der App zählt das Token). */
export function trackAuthResponse(url: string, ok: boolean, s: Store | null = store()) {
  if (!ok) return;
  const path = url.split('#')[0]!;
  if (SIGN_OUT_PATH.test(path)) clearAccountMarker(s);
  else if (SIGN_IN_PATH.test(path)) setAccountMarker(s);
}
/** `get-session` kam durch: mit Nutzer Marker setzen, ohne (abgelaufen/abgemeldet) löschen. */
export function trackSessionResult(hasUser: boolean, s: Store | null = store()) {
  if (hasUser) setAccountMarker(s);
  else clearAccountMarker(s);
}

/** Antwort, die der Server auf `get-session` ohne Sitzung gibt (Better Auth: `200 null`) – hier lokal erzeugt, ohne Netz. */
export const emptySessionResponse = () => new Response('null', { status: 200, headers: { 'Content-Type': 'application/json' } });

/** `fetch` für den Auth-Client: sperrt die Sitzungsabfrage ohne Anlass und führt den Marker nach. */
export function makeGatedFetch(base: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (SESSION_PATH.test(url)) {
      await tokenReady(); // App: erst den Schlüsselbund lesen, sonst sieht der Start kein Token
      if (!shouldQuerySession()) return emptySessionResponse();
      const res = await base(input, init);
      if (res.ok && !isTauri) {
        try {
          const j = (await res.clone().json()) as { user?: unknown } | null;
          trackSessionResult(!!j?.user);
        } catch {
          /* keine Auswertung möglich: Marker unverändert */
        }
      }
      return res;
    }
    const res = await base(input, init);
    if (!isTauri) trackAuthResponse(url, res.ok);
    return res;
  };
}
