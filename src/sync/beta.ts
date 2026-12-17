/**
 * Schalter „Sync (experimentell)“ für Konto und Sync. Im öffentlichen Build ist beides unsichtbar, bis jemand ihn in den Einstellungen
 * einschaltet (siehe `betaSwitch.ts`) oder `?beta=sync` öffnet (`?beta=off` schaltet wieder aus). Der Wert bleibt in localStorage;
 * in der Entwicklung ist er immer an.
 * Ein Einladungslink (`#sync=`) oder die Kopplungsseite (`/koppeln`) schaltet ihn von selbst ein.
 */
const KEY = 'mitschrift:beta-sync';

interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const store = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

let cached: boolean | null = null;

export function betaEnabled(s: Store | null = store(), dev = import.meta.env.DEV): boolean {
  if (dev) return true;
  if (s !== store()) return readFlag(s);
  return (cached ??= readFlag(s));
}

function readFlag(s: Store | null): boolean {
  try {
    return s?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setBeta(on: boolean, s: Store | null = store()) {
  if (s === store()) cached = on;
  try {
    if (on) s?.setItem(KEY, '1');
    else s?.removeItem(KEY);
  } catch {
    /* Speicher gesperrt: gilt dann nur bis zum Neuladen */
  }
}

/** Liest `?beta=sync|off` aus der Adresse. Gibt die Adresse ohne den Parameter zurück (oder `null`, wenn er fehlt). */
export function applyBetaParam(search: string, s: Store | null = store()): string | null {
  const p = new URLSearchParams(search);
  const v = p.get('beta');
  if (v === null) return null;
  if (v === 'sync') setBeta(true, s);
  else if (v === 'off') setBeta(false, s);
  p.delete('beta');
  const rest = p.toString();
  return rest ? `?${rest}` : '';
}

/** Beim Start: Parameter anwenden, aus der Adresszeile entfernen; `#sync=`-Links und `/koppeln` schalten ein. */
export function initBeta(
  loc: Pick<Location, 'search' | 'hash' | 'pathname'> = location,
  s: Store | null = store(),
  replace: (url: string) => void = (url) => history.replaceState(history.state, '', url),
) {
  const search = applyBetaParam(loc.search, s);
  if (search !== null) replace(loc.pathname + search + loc.hash);
  if (loc.hash.startsWith('#sync=') || loc.pathname.replace(/\/+$/, '').endsWith('/koppeln')) setBeta(true, s);
}
