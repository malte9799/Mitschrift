import { useSyncExternalStore } from 'react';

/** Darstellungs- und Schreib-Einstellungen (pro Gerät). Wirken über CSS-Variablen bzw. Attribute am <html>. */
export type PageWidth = 'narrow' | 'normal' | 'wide' | 'full';
export type DocFont = 'sans' | 'serif' | 'mono';
export type LineHeight = 'compact' | 'normal' | 'airy';
export type FontSize = 'small' | 'normal' | 'large';

export type CaretStyle = 'blink' | 'fade';
export const CARET_STYLES: Record<CaretStyle, { label: string }> = { blink: { label: 'Blinken' }, fade: { label: 'Überblenden' } };

export interface Prefs {
  pageWidth: PageWidth;
  font: DocFont;
  lineHeight: LineHeight;
  fontSize: FontSize;
  /** Rechtschreibprüfung des Systems in Notizen. */
  spellcheck: boolean;
  /** Einblend-Animationen und Übergänge abschalten. */
  reduceMotion: boolean;
  /** In der Notizliste keine Textvorschau zeigen. */
  compactList: boolean;
  /** Text-Cursor im Editor: Dauer sichtbar/unsichtbar in ms, Übergang, Farbe ('' = Akzent) und Dicke in px. */
  caretOn: number;
  caretOff: number;
  caretStyle: CaretStyle;
  caretColor: string;
  caretWidth: number;
  /** Eigene Akzentfarbe ('' = die der Farbpalette). */
  accent: string;
  /** Eigene Menüleiste oben im Browser (in der App gibt es die von macOS bzw. des Systems). */
  menuBar: boolean;
}

/** Vorgaben für die Akzentfarbe; jede Farbe geht auch über den Farbwähler. */
export const ACCENTS: { label: string; color: string }[] = [
  { label: 'Indigo', color: '#5B5BD6' },
  { label: 'Blau', color: '#3E7BFA' },
  { label: 'Türkis', color: '#12A594' },
  { label: 'Grün', color: '#30A46C' },
  { label: 'Gelb', color: '#E5A00D' },
  { label: 'Orange', color: '#FF825A' },
  { label: 'Rot', color: '#E5484D' },
  { label: 'Pink', color: '#E93D82' },
  { label: 'Violett', color: '#8E4EC6' },
];

export const PAGE_WIDTHS: Record<PageWidth, { label: string; css: string }> = {
  narrow: { label: 'Schmal', css: '600px' },
  normal: { label: 'Standard', css: '720px' },
  wide: { label: 'Breit', css: '920px' },
  full: { label: 'Volle Breite', css: '100%' },
};
export const DOC_FONTS: Record<DocFont, { label: string; css: string }> = {
  sans: { label: 'Sans', css: 'var(--sans)' },
  serif: { label: 'Serif', css: '"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif' },
  mono: { label: 'Mono', css: 'var(--mono)' },
};
export const LINE_HEIGHTS: Record<LineHeight, { label: string; css: string }> = {
  compact: { label: 'Kompakt', css: '1.45' },
  normal: { label: 'Normal', css: '1.7' },
  airy: { label: 'Luftig', css: '1.95' },
};
export const FONT_SIZES: Record<FontSize, { label: string; css: string }> = {
  small: { label: 'Klein', css: '15px' },
  normal: { label: 'Normal', css: '17px' },
  large: { label: 'Groß', css: '19px' },
};

const DEFAULTS: Prefs = { pageWidth: 'normal', font: 'sans', lineHeight: 'normal', fontSize: 'normal', spellcheck: true, reduceMotion: false, compactList: false, caretOn: 530, caretOff: 530, caretStyle: 'blink', caretColor: '', caretWidth: 2, accent: '', menuBar: false };

const within = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && v >= min && v <= max ? v : fallback);
const KEY = 'mitschrift.prefs';

function load(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return {
      pageWidth: v.pageWidth && v.pageWidth in PAGE_WIDTHS ? v.pageWidth : DEFAULTS.pageWidth,
      font: v.font && v.font in DOC_FONTS ? v.font : DEFAULTS.font,
      lineHeight: v.lineHeight && v.lineHeight in LINE_HEIGHTS ? v.lineHeight : DEFAULTS.lineHeight,
      fontSize: v.fontSize && v.fontSize in FONT_SIZES ? v.fontSize : DEFAULTS.fontSize,
      spellcheck: v.spellcheck ?? DEFAULTS.spellcheck,
      reduceMotion: v.reduceMotion ?? DEFAULTS.reduceMotion,
      compactList: v.compactList ?? DEFAULTS.compactList,
      caretOn: within(v.caretOn, 100, 1500, DEFAULTS.caretOn),
      caretOff: within(v.caretOff, 0, 1500, DEFAULTS.caretOff),
      caretStyle: v.caretStyle && v.caretStyle in CARET_STYLES ? v.caretStyle : DEFAULTS.caretStyle,
      caretColor: /^#[0-9a-f]{6}$/i.test(v.caretColor ?? '') ? v.caretColor! : DEFAULTS.caretColor,
      caretWidth: within(v.caretWidth, 1, 6, DEFAULTS.caretWidth),
      menuBar: v.menuBar ?? DEFAULTS.menuBar,
      accent: /^#[0-9a-f]{6}$/i.test(v.accent ?? '') ? v.accent! : DEFAULTS.accent,
    };
  } catch {
    return DEFAULTS;
  }
}

/** Relative Helligkeit (0–1) einer #rrggbb-Farbe. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

let prefs = load();
const listeners = new Set<() => void>();

function apply(p: Prefs) {
  const root = document.documentElement;
  root.style.setProperty('--page-w', PAGE_WIDTHS[p.pageWidth].css);
  root.style.setProperty('--doc-font', DOC_FONTS[p.font].css);
  root.style.setProperty('--doc-lh', LINE_HEIGHTS[p.lineHeight].css);
  root.style.setProperty('--doc-size', FONT_SIZES[p.fontSize].css);
  root.style.setProperty('--pref-caret-width', `${p.caretWidth}px`);
  if (p.caretColor) root.style.setProperty('--pref-caret-color', p.caretColor);
  else root.style.removeProperty('--pref-caret-color');
  // Eigene Akzentfarbe: inline am <html>, damit sie über jeder Palette liegt; die hellen Töne entstehen aus Papier + Akzent.
  const accentVars = ['--accent', '--accent-bg', '--accent-soft', '--on-accent'];
  if (p.accent) {
    root.style.setProperty('--accent', p.accent);
    root.style.setProperty('--accent-bg', `color-mix(in srgb, ${p.accent} 15%, var(--paper))`);
    root.style.setProperty('--accent-soft', `color-mix(in srgb, ${p.accent} 28%, var(--paper))`);
    root.style.setProperty('--on-accent', luminance(p.accent) > 0.55 ? '#141416' : '#FFFFFF');
  } else accentVars.forEach((v) => root.style.removeProperty(v));
  root.toggleAttribute('data-reduce-motion', p.reduceMotion);
  root.toggleAttribute('data-menubar', p.menuBar);
  root.toggleAttribute('data-compact-list', p.compactList);
  document.querySelectorAll('.ProseMirror').forEach((el) => el.setAttribute('spellcheck', String(p.spellcheck)));
}
apply(prefs);

export const getPrefs = () => prefs;
export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  setPrefs({ [key]: value } as Partial<Prefs>);
}
/** Mehrere Werte auf einmal (z. B. beide Griffe des Blink-Reglers). */
export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* ignorieren */
  }
  apply(prefs);
  listeners.forEach((l) => l());
}
export function resetPrefs() {
  prefs = DEFAULTS;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignorieren */
  }
  apply(prefs);
  listeners.forEach((l) => l());
}

export function subscribePrefs(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribePrefs, () => prefs);
}
