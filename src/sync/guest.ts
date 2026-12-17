/** Name und Farbe von Gästen in Link-Freigaben: „Gast“ plus kurzer Zufallsteil, änderbar, nur auf diesem Gerät (localStorage). */
const KEY = 'mitschrift:share-guest';
const COLORS = ['#5B5BD6', '#E5484D', '#30A46C', '#F76B15', '#0091FF', '#AB4ABA', '#E93D82'];

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export const makeGuestName = () => `Gast ${[...crypto.getRandomValues(new Uint8Array(2))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

export function getGuestName(s: Storage | null = store()): string {
  try {
    const v = s?.getItem(KEY)?.trim();
    if (v) return v.slice(0, 40);
  } catch {
    /* gesperrt */
  }
  const name = makeGuestName();
  setGuestName(name, s);
  return name;
}

export function setGuestName(name: string, s: Storage | null = store()) {
  try {
    s?.setItem(KEY, name.trim().slice(0, 40));
  } catch {
    /* gilt dann nur bis zum Neuladen */
  }
}

export const guestColor = (clientId: number) => COLORS[clientId % COLORS.length];
