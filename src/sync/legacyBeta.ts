/**
 * Sync ist regulär verfügbar; den früheren Schalter „Sync (experimentell)“ gibt es nicht mehr.
 * Altlasten bleiben harmlos: `?beta=sync` / `?beta=off` in alten Links (und der alten Checkout-Rückkehr) werden aus der Adresse
 * entfernt, ohne Wirkung; der gespeicherte Schalter in localStorage wird einmal beim Start gelöscht.
 */
const KEY = 'mitschrift:beta-sync';

interface Store {
  removeItem(k: string): void;
}

const store = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Adresse ohne `beta`-Parameter (`null`, wenn er fehlt). */
export function stripBetaParam(search: string): string | null {
  const p = new URLSearchParams(search);
  if (!p.has('beta')) return null;
  p.delete('beta');
  const rest = p.toString();
  return rest ? `?${rest}` : '';
}

/** Beim Start aufrufen: Parameter aus der Adresszeile nehmen, alten Schalter löschen. */
export function cleanupLegacyBeta(
  loc: Pick<Location, 'search' | 'hash' | 'pathname'> = location,
  s: Store | null = store(),
  replace: (url: string) => void = (url) => history.replaceState(history.state, '', url),
) {
  const search = stripBetaParam(loc.search);
  if (search !== null) replace(loc.pathname + search + loc.hash);
  try {
    s?.removeItem(KEY);
  } catch {
    /* Speicher gesperrt: egal */
  }
}
