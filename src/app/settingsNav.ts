/** Einstellungen als eigene Seite: Pfade der Bereiche, Rückweg und die Aktionen, die das Menü bereitstellt. */

export const SETTINGS_PATH = '/einstellungen';

export type SectionId = 'general' | 'writing' | 'learning' | 'appearance' | 'connectors' | 'storage' | 'account' | 'shortcuts' | 'about';

/** Bereich ↔ Adresse, z. B. `/einstellungen/darstellung`. */
export const SECTION_SLUG: Record<SectionId, string> = {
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
