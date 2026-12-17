import { useSyncExternalStore } from 'react';
import { isTauri } from '@/platform';

/** Einstellungen als eigene Seite: Pfade der Bereiche, Rückweg und die Aktionen, die das Menü bereitstellt. */

export const SETTINGS_PATH = '/einstellungen';

export type SectionId = 'vault' | 'vaultSync' | 'files' | 'trash' | 'vaults' | 'general' | 'writing' | 'learning' | 'appearance' | 'connectors' | 'storage' | 'account' | 'shortcuts' | 'about';

/** Bereich ↔ Adresse, z. B. `/einstellungen/darstellung`. */
export const SECTION_SLUG: Record<SectionId, string> = {
  vault: 'vault',
  vaultSync: 'sync',
  files: 'dateien',
  trash: 'papierkorb',
  vaults: 'vaults',
  general: 'allgemein',
  writing: 'schreiben',
  learning: 'lernen',
  appearance: 'erscheinungsbild',
  connectors: 'konnektoren',
  storage: 'speicher',
  account: 'konto',
  shortcuts: 'tastenkuerzel',
  about: 'info',
};

export const sectionFromSlug = (slug?: string) => (Object.keys(SECTION_SLUG) as SectionId[]).find((k) => SECTION_SLUG[k] === slug);
export const settingsPath = (section?: SectionId) => (section ? `${SETTINGS_PATH}/${SECTION_SLUG[section]}` : SETTINGS_PATH);
export const isSettingsPath = (path: string) => path === SETTINGS_PATH || path.startsWith(`${SETTINGS_PATH}/`);

/** Aktionen, die im Menü liegen (sie brauchen dessen Dialoge) und von der Seite nur angestoßen werden. */
export interface SettingsActions {
  pickFolder: () => void;
  unlinkFolder: () => void;
  backup: () => void;
  restore: () => void;
  openWelcome: () => void;
}

let actions: SettingsActions | null = null;
export const setSettingsActions = (next: SettingsActions) => void (actions = next);
export const getSettingsActions = () => actions;

/** Wohin „Schließen“ (Esc, ⌘,) zurückführt: die zuletzt besuchte Seite außerhalb der Einstellungen. */
let returnTo = '/';
export function rememberReturn(path: string) {
  if (!isSettingsPath(path)) returnTo = path;
}
export const settingsReturn = () => returnTo;

/** Bereiche der Einstellungen in Gruppen – die Navigation steht am Desktop in der linken Seitenleiste. */
export const NAV: { label: string; items: { id: SectionId; label: string }[] }[] = [
  // Ganz oben: der offene Vault.
  {
    label: 'Vault',
    items: [
      { id: 'vault', label: 'Allgemein' },
      { id: 'vaultSync', label: 'Sync' },
      { id: 'storage', label: 'Backup' },
      { id: 'files', label: 'Dateien' },
      { id: 'trash', label: 'Papierkorb' },
      { id: 'vaults', label: 'Alle Vaults' },
    ],
  },
  {
    label: 'Präferenzen',
    items: [
      { id: 'general', label: 'Allgemein' },
      { id: 'writing', label: 'Schreiben' },
      { id: 'learning', label: 'Lernen' },
      { id: 'appearance', label: 'Erscheinungsbild' },
    ],
  },
  ...(isTauri ? [{ label: 'Verbinden', items: [{ id: 'connectors' as const, label: 'Konnektoren' }] }] : []),
  { label: 'Konto', items: [{ id: 'account', label: 'Konto' }] },
  {
    label: 'Hilfe',
    items: [
      { id: 'shortcuts', label: 'Tastenkürzel' },
      { id: 'about', label: 'Über Mitschrift' },
    ],
  },
];

/** Zuletzt offener Bereich (am Desktop öffnet `/einstellungen` dort). */
let last: SectionId = 'vault';
export const lastSection = () => last;
export const setLastSection = (id: SectionId) => void (last = id);

/** Suchtext der Einstellungen – Eingabe in der Seitenleiste, Ergebnisse auf der Seite. */
let query = '';
const listeners = new Set<() => void>();
export function setSettingsQuery(next: string) {
  if (next === query) return;
  query = next;
  listeners.forEach((l) => l());
}
export function useSettingsQuery() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => query,
  );
}

/** Ab dieser Breite liegt die Seitenleiste über dem Inhalt (siehe app.css) – dann bleibt die Navigation auf der Seite. */
export const SIDE_OVERLAY_QUERY = '(max-width: 860px)';
