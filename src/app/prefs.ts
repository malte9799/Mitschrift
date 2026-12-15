import { useSyncExternalStore } from 'react';

/** Darstellungs- und Schreib-Einstellungen (pro Gerät). Wirken über CSS-Variablen bzw. Attribute am <html>. */
export type PageWidth = 'narrow' | 'normal' | 'wide' | 'full';
export type DocFont = 'sans' | 'serif' | 'mono';
export type LineHeight = 'compact' | 'normal' | 'airy';
export type FontSize = 'small' | 'normal' | 'large';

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
}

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

const DEFAULTS: Prefs = { pageWidth: 'normal', font: 'sans', lineHeight: 'normal', fontSize: 'normal', spellcheck: true, reduceMotion: false, compactList: false };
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
    };
  } catch {
    return DEFAULTS;
  }
}

let prefs = load();
const listeners = new Set<() => void>();

function apply(p: Prefs) {
  const root = document.documentElement;
  root.style.setProperty('--page-w', PAGE_WIDTHS[p.pageWidth].css);
  root.style.setProperty('--doc-font', DOC_FONTS[p.font].css);
  root.style.setProperty('--doc-lh', LINE_HEIGHTS[p.lineHeight].css);
  root.style.setProperty('--doc-size', FONT_SIZES[p.fontSize].css);
  root.toggleAttribute('data-reduce-motion', p.reduceMotion);
  root.toggleAttribute('data-compact-list', p.compactList);
  document.querySelectorAll('.ProseMirror').forEach((el) => el.setAttribute('spellcheck', String(p.spellcheck)));
}
apply(prefs);

export const getPrefs = () => prefs;
export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  prefs = { ...prefs, [key]: value };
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

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}
