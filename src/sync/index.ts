import { useSyncExternalStore } from 'react';
import { setSyncHooks } from '@/storage';
import { idbAdapter } from '@/storage/idbAdapter';
import { getVaultState } from '@/storage/vault';
import { ApiError, api, authHeaders } from '@/account/client';
import { currentUser } from '@/account/useSession';
import { isTauri } from '@/platform';
import { createApplier, createHooks } from './bridge';
import { deriveKeys, generateSecret } from './crypto';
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

/** Link mit Schlüssel (bleibt im `#`-Teil, geht nie an den Server) und optional einer Einladung. */
export interface SyncLink extends SyncConfig {
  invite?: string;
}

export const buildLink = (c: SyncConfig, invite?: string, origin = location.origin) =>
  `${origin}/#sync=${c.spaceId}.${c.secret}${invite ? `.${invite}` : ''}`;

/** Liest `…#sync=<Bereich>.<Schlüssel>[.<Einladung>]` (oder nur den Teil nach „sync=“). */
export function parseLink(text: string): SyncLink | null {
  const m = /(?:#|^)(?:sync=)?([A-Za-z0-9_-]{22,64})\.([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{16,128}))?\s*$/.exec(text.trim());
  return m ? { spaceId: m[1], secret: m[2], ...(m[3] ? { invite: m[3] } : {}) } : null;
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
    transport: httpTransport(config.spaceId, apiBase(isTauri), authHeaders),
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

/** Neuen Bereich auf dem Server anlegen (Anmeldung nötig); das Gerät lädt danach alle Notizen hoch. */
export async function createSpace(): Promise<SyncConfig> {
  const { id } = await api<{ id: string }>('POST', '/api/spaces');
  const c = { spaceId: id, secret: generateSecret() };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  return c;
}

/** Einladungslink für andere (nur Besitzer): Einladung vom Server, Schlüssel bleibt lokal. */
export async function createInviteLink(c: SyncConfig, role: 'editor' | 'viewer'): Promise<string> {
  const { token } = await api<{ token: string }>('POST', `/api/spaces/${encodeURIComponent(c.spaceId)}/invites`, { role });
  return buildLink(c, token);
}

export function joinSpace(c: SyncConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ spaceId: c.spaceId, secret: c.secret }));
}

// ---- Beitritt: erst anmelden, dann Einladung einlösen ---------------------------------------------------------------

const PENDING_KEY = 'mitschrift:sync-join';

/** Beitritt vormerken; er läuft weiter, sobald jemand angemeldet ist (auch nach OAuth-Weiterleitung). */
export function setPendingJoin(link: SyncLink) {
  localStorage.setItem(PENDING_KEY, JSON.stringify(link));
}

export function getPendingJoin(): SyncLink | null {
  try {
    const l = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null');
    return l?.spaceId && l?.secret ? l : null;
  } catch {
    return null;
  }
}

export type JoinResult = { kind: 'none' | 'needs-login' | 'joined' } | { kind: 'error'; message: string };

export async function completePendingJoin(): Promise<JoinResult> {
  const p = getPendingJoin();
  if (!p) return { kind: 'none' };
  if (!(await currentUser())) return { kind: 'needs-login' };
  try {
    // Ohne Einladung (z. B. zweites Gerät des Besitzers) genügt die bestehende Mitgliedschaft.
    if (p.invite) {
      const r = await api<{ spaceId: string }>('POST', '/api/invites/accept', { token: p.invite });
      if (r.spaceId !== p.spaceId) throw new ApiError(400, 'Die Einladung gehört nicht zu diesem Link.');
    } else {
      await api('GET', `/api/spaces/${encodeURIComponent(p.spaceId)}/me`);
    }
  } catch (e) {
    localStorage.removeItem(PENDING_KEY);
    const message =
      e instanceof ApiError && e.status === 403 ? 'Du bist kein Mitglied dieses Bereichs. Bitte um einen neuen Einladungslink.' : e instanceof Error ? e.message : 'Der Beitritt hat nicht geklappt.';
    return { kind: 'error', message };
  }
  localStorage.removeItem(PENDING_KEY);
  joinSpace(p);
  return { kind: 'joined' };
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
