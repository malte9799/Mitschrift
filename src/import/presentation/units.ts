/** Hilfen für Einheiten und Farben beim Import. */

export const EMU_PER_PT = 12700;
export const EMU_PER_CM = 360000;

/** Länge mit Einheit („2.5cm“, „1in“, „12pt“, „10mm“, „96px“) in Zentimeter. */
export function lengthToCm(v: string | undefined): number | null {
  if (!v) return null;
  const m = /^(-?[\d.]+)\s*(cm|mm|in|pt|px|pc)?$/.exec(v.trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  switch (m[2]) {
    case 'mm':
      return n / 10;
    case 'in':
      return n * 2.54;
    case 'pt':
      return (n / 72) * 2.54;
    case 'px':
      return (n / 96) * 2.54;
    case 'pc':
      return (n / 6) * 2.54;
    default:
      return n;
  }
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

/** Relative Helligkeit 0–1. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

/** Helligkeit ändern wie PowerPoint (lumMod/lumOff als Anteile, 1 = unverändert/0). */
export function adjustLum(hex: string, mod: number, off: number): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const [nr, ng, nb] = hslToRgb(h, s, clamp(l * mod + off, 0, 1));
  return rgbToHex(nr, ng, nb);
}

/** Nächstes Seitenverhältnis. */
export const aspectFor = (w: number, h: number): '16:9' | '4:3' => (h > 0 && w / h > 1.55 ? '16:9' : '4:3');

export const mimeOf = (name: string): string | null => {
  const ext = name.split('.').pop()?.toLowerCase();
  return (
    ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' } as Record<string, string>)[ext ?? ''] ?? null
  );
};

/** Nachricht, die dem Nutzer direkt angezeigt wird. */
export class PresentationImportError extends Error {}

export interface ImportContext {
  /** Legt ein Bild ab und liefert die Quelle (`file:<id>`). */
  storeImage: (blob: Blob) => Promise<string>;
  /** Lässt der Oberfläche Luft (zwischen den Folien). */
  yieldUi?: () => Promise<void>;
}

export interface ImportResult {
  title: string;
  deck: import('@/blocks/presentation/model').Deck;
  warnings: string[];
}
