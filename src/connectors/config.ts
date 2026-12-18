import { useSyncExternalStore } from 'react';
import { DEFAULT_SCOPE, normalizeScope, type McpScope } from './scope';

export type ProviderId = 'anthropic' | 'openai' | 'ollama';

/** Einstellungen der Konnektoren – ohne Geheimnisse (die liegen im Schlüsselbund). */
export interface ConnectorConfig {
  mcpEnabled: boolean;
  /** Dürfen Agenten Notizen anlegen und ergänzen? */
  mcpWrite: boolean;
  /** Welche Dokumente Agenten sehen (siehe `scope.ts`). */
  mcpScope: McpScope;
  provider: ProviderId;
  models: Record<ProviderId, string>;
  ollamaUrl: string;
  /** Beta: Assistent unten rechts im Dokument. */
  assistant: boolean;
}

const KEY = 'mitschrift-connectors';
const DEFAULTS: ConnectorConfig = {
  mcpEnabled: false,
  mcpWrite: false,
  mcpScope: DEFAULT_SCOPE,
  provider: 'anthropic',
  models: { anthropic: 'claude-opus-5-5', openai: '', ollama: '' },
  ollamaUrl: 'http://localhost:11434',
  assistant: false,
};

function load(): ConnectorConfig {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ConnectorConfig>;
    return { ...DEFAULTS, ...stored, models: { ...DEFAULTS.models, ...stored.models }, mcpScope: normalizeScope(stored.mcpScope) };
  } catch {
    return DEFAULTS;
  }
}

let config = load();
const listeners = new Set<() => void>();

export const getConfig = () => config;

export function setConfig(patch: Partial<ConnectorConfig>) {
  config = { ...config, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(config));
  } catch {
    /* ignorieren */
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export const useConnectorConfig = () => useSyncExternalStore(subscribe, getConfig);
