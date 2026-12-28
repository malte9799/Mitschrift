import { invoke } from '@tauri-apps/api/core';

/** Zugangsdaten liegen im Schlüsselbund des Systems (macOS: in einer nur für dich lesbaren Datei), nie im Notiz-Ordner oder in `localStorage`. */
export type SecretName = 'anthropic' | 'openai' | 'github' | 'ical';

export const getSecret = (name: SecretName) => invoke<string | null>('secret_get', { name });
/** Leerer Wert löscht den Eintrag. */
export const setSecret = (name: SecretName, value: string) => invoke<void>('secret_set', { name, value });
