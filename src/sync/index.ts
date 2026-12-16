import { useSyncExternalStore } from 'react';
import { setSyncHooks } from '@/storage';
import { idbAdapter } from '@/storage/idbAdapter';
import { getVaultState } from '@/storage/vault';
import { isTauri } from '@/platform';
import { createApplier, createHooks } from './bridge';
import { deriveKeys, generateSecret, generateSpaceId } from './crypto';
import { SyncDb } from './db';
import { SyncEngine, type SyncStatus } from './engine';
import { apiBase, httpTransport } from './transport';

const CONFIG_KEY = 'mitschrift:sync';
const DB_PREFIX = 'mitschrift-sync:';

export interface SyncConfig {
  spaceId: string;
  secret: string;
}

export function getSyncConfig(): SyncConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null');
    return c?.spaceId && c?.secret ? c : null;
  } catch {
    return null;
  }
}

export const buildLink = (c: SyncConfig, origin = location.origin) => `${origin}/#sync=${c.spaceId}.${c.secret}`;

/** Liest `…#sync=<Bereich>.<Schlüssel>` (oder nur den Teil nach „sync=“). */
export function parseLink(text: string): SyncConfig | null {
  const m = /(?:#|^)(?:sync=)?([A-Za-z0-9_-]{22,64})\.([A-Za-z0-9_-]{43})\s*$/.exec(text.trim());
  return m ? { spaceId: m[1], secret: m[2] } : null;
}

let engine: SyncEngine | null = null;
const listeners = new Set<() => void>();
const OFF: SyncStatus = { conn: 'off', pending: 0, seeding: null };
let schemaPromise: Promise<import('@tiptap/pm/model').Schema> | null = null;

/** Schema des Editors, nur bei Bedarf geladen (Seeding). */
function editorSchema() {
  schemaPromise ??= Promise.all([import('@tiptap/core'), import('@/editor/extensions')]).then(([core, ext]) => core.getSchema(ext.noteExtensions));
  return schemaPromise;
}

export function getEngine() {
  return engine;
}

/** Sync ist für dieses Gerät eingerichtet und läuft (nur im Browser-/App-Speicher). */
export function syncConfigured() {
  return !!getSyncConfig() && getVaultState().kind === 'browser';
}

/** Beim Start aufrufen, nachdem der Speicherort feststeht. */
export function startSync(): Promise<void> {
  starting ??= doStart().catch((err) => {
    starting = null;
    console.error('Mitschrift Sync:', err);
  });
  return starting;
}
let starting: Promise<void> | null = null;

async function doStart() {
  const config = getSyncConfig();
  if (!config || engine || getVaultState().kind !== 'browser') return;
  const keys = await deriveKeys(config.secret);
  const db = await SyncDb.open(DB_PREFIX + config.spaceId);
  const e: SyncEngine = new SyncEngine({
    keys,
    db,
    transport: httpTransport(config.spaceId, apiBase(isTauri)),
    applier: createApplier(() => e),
    schema: editorSchema,
    // Erst nach dem ersten Abgleich: nur Notizen, die der Bereich noch nicht kennt, werden hochgeladen.
    listNotes: () => idbAdapter.listNotes(),
  });
  engine = e;
  e.subscribe(() => listeners.forEach((l) => l()));
  setSyncHooks(createHooks(() => e));
  await e.start();
  listeners.forEach((l) => l());
}

/** Neuen Bereich anlegen (Gerät lädt danach alle Notizen hoch). */
export function createSpace(): SyncConfig {
  const c = { spaceId: generateSpaceId(), secret: generateSecret() };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  return c;
}

export function joinSpace(c: SyncConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
}

/** Sync auf diesem Gerät beenden; lokale Notizen bleiben, der lokale Sync-Zustand wird gelöscht. */
export async function leaveSpace() {
  const c = getSyncConfig();
  engine?.stop();
  engine = null;
  starting = null;
  setSyncHooks(null);
  localStorage.removeItem(CONFIG_KEY);
  if (c) await SyncDb.destroy(DB_PREFIX + c.spaceId).catch(() => undefined);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => engine?.getStatus() ?? OFF,
  );
}
