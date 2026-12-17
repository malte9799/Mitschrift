import { useSyncExternalStore } from 'react';
import { isTauri } from '@/platform';
import type { IconName } from '@/ui/Icon';
import { betaEnabled } from '@/sync/beta';

/** Einstellungen als eigene Seite: Pfade der Bereiche, Rückweg und die Aktionen, die das Menü bereitstellt. */

export const SETTINGS_PATH = '/einstellungen';

export type SectionId = 'vault' | 'vaultSync' | 'files' | 'trash' | 'vaults' | 'general' | 'writing' | 'learning' | 'appearance' | 'connectors' | 'account' | 'shortcuts' | 'about';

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

/**
 * Bereiche der Einstellungen – die Navigation steht am Desktop in der linken Seitenleiste. Gruppen haben keine
 * Überschrift, nur eine Trennlinie dazwischen (wie die Claude-App); jeder Bereich hat ein Icon.
 */
export const NAV: { id: SectionId; label: string; icon: IconName }[][] = [
  // Ganz oben: der offene Vault.
  [
    { id: 'vault', label: 'Vault', icon: 'folder' },
    { id: 'vaultSync', label: 'Sync', icon: 'cloud' },
    { id: 'files', label: 'Dateien', icon: 'file' },
    { id: 'trash', label: 'Papierkorb', icon: 'trash' },
    { id: 'vaults', label: 'Alle Vaults', icon: 'collection' },
  ],
  [
    { id: 'general', label: 'Allgemein', icon: 'sliders' },
    { id: 'writing', label: 'Schreiben', icon: 'pencil' },
    { id: 'learning', label: 'Lernen', icon: 'cards' },
    { id: 'appearance', label: 'Darstellung', icon: 'palette' },
    ...(isTauri ? [{ id: 'connectors' as const, label: 'Konnektoren', icon: 'link' as const }] : []),
  ],
  [
    { id: 'account', label: 'Konto', icon: 'user' },
    { id: 'shortcuts', label: 'Tastenkürzel', icon: 'kbd' },
    { id: 'about', label: 'Über Mitschrift', icon: 'info' },
  ],
];

/** Navigation ohne Bereiche, die gerade nicht gelten (Konto nur mit Sync), und ohne leere Gruppen. */
export const visibleNav = () => NAV.map((g) => g.filter((i) => i.id !== 'account' || betaEnabled())).filter((g) => g.length > 0);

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
