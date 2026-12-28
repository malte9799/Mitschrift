/**
 * Womit wurde zuletzt gezeigt? Geräte mit Finger *und* Maus (iPad mit Trackpad, Touch-Laptop) wechseln mittendrin,
 * deshalb zählt der letzte Zeiger und nicht die Geräteart. Vor der ersten Berührung gilt, was das Gerät meldet.
 */
let touch = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

if (typeof document !== 'undefined') {
  window.addEventListener('pointerdown', (e) => (touch = e.pointerType === 'touch' || e.pointerType === 'pen'), true);
}

export const isTouchInput = () => touch;
