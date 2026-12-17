/** Liest und entfernt `abo=ok` aus der Adresse (läuft beim Laden des Moduls, bevor die App andere Parameter anfasst). */
export function takeCheckoutReturn(search: string): { found: boolean; rest: string } {
  const p = new URLSearchParams(search);
  const found = p.get('abo') === 'ok';
  if (found) p.delete('abo');
  const rest = p.toString();
  return { found, rest: rest ? `?${rest}` : '' };
}
