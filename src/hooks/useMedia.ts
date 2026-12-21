import { useSyncExternalStore } from 'react';

/** Reagiert auf eine Media-Query (z. B. Fensterbreite), auch beim Drehen oder Größenändern. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Schmale Ansicht (Handy): dort gelten eigene Bedienmuster – Blätter statt Seitenleisten, größere Tippflächen. */
export const MOBILE_QUERY = '(max-width: 760px)';
export const useIsMobile = () => useMedia(MOBILE_QUERY);

/** Sehr niedrig (Handy quer): Arbeitsflächen sparen an der Höhe. Gleicher Wert wie in styles/workspace.css. */
export const SHORT_QUERY = '(max-height: 500px)';
export const useIsShort = () => useMedia(SHORT_QUERY);
/** Tablet und schmales Fenster: Informationen liegen über der Arbeitsfläche, statt ihr Breite zu nehmen. */
export const OVERLAY_QUERY = '(max-width: 1100px)';
