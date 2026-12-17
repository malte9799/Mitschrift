import { useEffect, useState, useSyncExternalStore } from 'react';
import { getActiveAdapter, setSyncHooks } from '@/storage';
import { activeAppVaultId, createAppVault, getAppVault, removeAppVault, renameAppVault, setActiveAppVault } from '@/storage/appVaults';
import { getFolderAdapter, getVaultState, openAppVault } from '@/storage/vault';
import { ApiError, api, authHeaders } from '@/account/client';
import { getKeyState, refreshKeyState } from '@/account/keyState';
import { currentUser } from '@/account/useSession';
import { isTauri } from '@/platform';
import { betaEnabled } from './beta';
import { KeyRing } from './crypto';
import { SyncDb } from './db';
import type { SyncEngine, SyncStatus } from './engine';
import { buildCloudList, type CloudVault, type ServerSpace } from './cloudVaults';
import { acceptInviteWithProof, approvePending, createSpaceWithKey, fetchMembers, loadKeyRing, migrateLegacySecret, putSpaceName, rotateKey } from './spaceKeys';
import { ShareRelay, addShareEntry, listShares, observeShares, removeShareEntry } from './shareRelay';
import { buildShareUrl, hashWriteSecret, httpShareTransport, newShareCredentials, type ShareEntry, type ShareRole } from './share';
import { apiBase, httpTransport, linkOrigin } from './transport';
import { disableFor, enableFor, type CloudCopy, type SwitchDeps } from './switch';
import { createVaultSync, type VaultSync } from './vaultSync';
import { appVaultSpace, linkedSpaceIds, readLink, writeLink, type LinkTarget, type SyncConfig } from './vaultLink';

export type { SyncConfig } from './vaultLink';

const DB_PREFIX = 'mitschrift-sync:';

// ---- Verknüpfung des offenen Vaults mit einem Bereich ------------------------------------------------------------------------
// Sync ist eine Option je Vault (siehe vaultLink.ts). Die Verknüpfung des *offenen* Vaults wird beim Start gelesen (`loadVaultLink`)
// und danach synchron aus dem Zwischenspeicher geliefert.

let link: SyncConfig | null = null;
let linkVersion = 0;
const listeners = new Set<() => void>();
const bump = () => {
  linkVersion++;
  listeners.forEach((l) => l());
};

/** Vault, dessen Verknüpfung gerade gilt: App-Speicher (nach ID) oder der offene Ordner. `null` ohne Speicher (Startbildschirm …). */
export function currentLinkTarget(): LinkTarget | null {
  const st = getVaultState();
  if (st.kind === 'browser') return { kind: 'app', id: activeAppVaultId() };
  const folder = getFolderAdapter();
  if (st.kind === 'folder' && folder) return { kind: 'folder', adapter: folder, ...(st.path ? { path: st.path } : {}) };
  return null;
}

/** Name des offenen Vaults (für die Cloud-Liste der anderen Geräte). */
export function currentVaultName(): string {
  const st = getVaultState();
  return st.kind === 'folder' ? st.name : (getAppVault(activeAppVaultId())?.name ?? 'App-Speicher');
}

/** Beim Start aufrufen, nachdem der Speicherort feststeht und bevor `startSync()` läuft. */
export async function loadVaultLink(): Promise<SyncConfig | null> {
  const t = currentLinkTarget();
  link = t ? await readLink(t).catch(() => null) : null;
  bump();
  return link;
}

/** Sync-Verknüpfung des offenen Vaults (`null`: Sync für diesen Vault aus). */
export function getSyncConfig(): SyncConfig | null {
  return link;
}

export function useSyncConfig(): SyncConfig | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => link,
  );
}

/** Ändert sich, wenn irgendein Vault verknüpft oder getrennt wird (für Listen mit Cloud-Symbolen). */
export function useLinkVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => linkVersion,
  );
}

function setCurrentLink(c: SyncConfig | null) {
  link = c;
  bump();
}

const runnableKind = () => {
  const k = getVaultState().kind;
  return k === 'browser' || k === 'folder';
};

/** Einladungslink ohne Bereichs-Schlüssel: `#sync=<Bereich>.<Einladung>.<Einladungs-Geheimnis>`. Das Geheimnis bleibt im `#`-Teil. */
export interface SyncLink {
  spaceId: string;
  invite: string;
  inviteSecret: string;
}

export const buildInviteLink = (l: SyncLink, origin = linkOrigin(isTauri)) => `${origin}/#sync=${l.spaceId}.${l.invite}.${l.inviteSecret}`;

/** Liest `…#sync=<Bereich>.<Einladung>.<Einladungs-Geheimnis>` (oder nur den Teil nach „sync=“). */
export function parseLink(text: string): SyncLink | null {
  const m = /(?:#|^)(?:sync=)?([A-Za-z0-9_-]{22,64})\.([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{43})\s*$/.exec(text.trim());
  return m ? { spaceId: m[1], invite: m[2], inviteSecret: m[3] } : null;
}

let engine: SyncEngine | null = null;
let vaultSync: VaultSync | null = null;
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

/** Sync ist für den offenen Vault eingerichtet und läuft (App-Speicher oder Ordner). */
export function syncConfigured() {
  return betaEnabled() && !!getSyncConfig() && runnableKind();
}

/**
 * Warum der Sync (noch) nicht läuft: `signed-out` nicht angemeldet · `locked` Verschlüsselung fehlt oder Gerät gesperrt ·
 * `waiting` Einladung angenommen, ein Besitzer-Gerät muss den Schlüssel noch freigeben · `removed` kein Mitglied mehr ·
 * `error` Schlüssel ließen sich nicht laden.
 */
export type SyncGate = 'ok' | 'signed-out' | 'locked' | 'waiting' | 'removed' | 'error';
let gate: SyncGate = 'ok';
function setGate(g: SyncGate) {
  if (g === gate) return;
  gate = g;
  listeners.forEach((l) => l());
}
let myRole: 'owner' | 'editor' | 'viewer' | null = null;
let keyRing: KeyRing | null = null;
/** Vermittelt zwischen den Notizen des Bereichs und ihren Link-Freigaben (nur Geräte mit Schreibrecht). */
let relay: ShareRelay | null = null;

export const getRing = () => keyRing;
export const getMyRole = () => myRole;

/** Beim Start aufrufen, nachdem der Speicherort feststeht. Ohne Anmeldung/Entsperren bleibt der Sync aus; erneut aufrufen, wenn sich das ändert. */
export function startSync(): Promise<void> {
  if (!betaEnabled()) return Promise.resolve();
  // Noch nichts zu starten (kein Vault mit Sync offen): nicht als „gestartet“ merken, sonst bliebe ein späteres Einschalten ohne Wirkung.
  if (!engine && (!getSyncConfig() || !runnableKind())) return Promise.resolve();
  starting ??= doStart().catch((err) => {
    starting = null;
    console.error('Mitschrift Sync:', err);
    setGate('error');
  });
  return starting;
}
let starting: Promise<void> | null = null;
let waitTimer: ReturnType<typeof setTimeout> | undefined;

/** Das Geheimnis aus Phase 1 aus dem lokalen Speicher entfernen (es liegt jetzt verpackt auf dem Server). */
async function dropLegacySecret(c: SyncConfig) {
  const t = currentLinkTarget();
  if (!t || getSyncConfig()?.spaceId !== c.spaceId) return;
  await writeLink(t, { spaceId: c.spaceId });
  setCurrentLink({ spaceId: c.spaceId });
}

async function doStart() {
  const config = getSyncConfig();
  if (!config || engine || !runnableKind()) return;
  const ks = getKeyState() === 'unknown' ? await refreshKeyState() : getKeyState();
  if (ks !== 'ready') {
    starting = null;
    return setGate(ks === 'signed-out' ? 'signed-out' : 'locked');
  }
  // Altbestand: Geheimnis aus dem lokalen Speicher als Version 1 für dieses Konto auf den Server legen.
  let legacy: KeyRing | null = null;
  if (config.secret) {
    try {
      await migrateLegacySecret(config.spaceId, config.secret);
      await dropLegacySecret(config);
    } catch (e) {
      if (e instanceof ApiError && e.status === 410) {
        starting = null;
        return void (await handleGone(config.spaceId));
      }
      if (!(e instanceof ApiError) || e.status >= 500) {
        // Kein Netz o. Ä.: heute mit dem alten Geheimnis weiterarbeiten, die Migration später wiederholen.
        legacy = await KeyRing.fromSecrets({ 1: config.secret });
      } else console.error('Mitschrift Sync: Migration', e);
    }
  }
  let ring = legacy;
  if (!ring) {
    try {
      ring = await loadKeyRing(config.spaceId);
    } catch (e) {
      starting = null;
      // Der Bereich wurde auf einem anderen Gerät gelöscht („Cloud-Kopie löschen“): hier lokal ausschalten, Notizen bleiben.
      if (e instanceof ApiError && e.status === 410) return void (await handleGone(config.spaceId));
      if (e instanceof ApiError && e.status === 403) {
        let gone = false;
        const me = await api<{ status: string }>('GET', `/api/spaces/${encodeURIComponent(config.spaceId)}/me`).catch((err) => {
          gone = err instanceof ApiError && err.status === 410;
          return null;
        });
        if (gone) return void (await handleGone(config.spaceId));
        if (me?.status === 'pending_key') {
          setGate('waiting');
          clearTimeout(waitTimer);
          waitTimer = setTimeout(() => void startSync(), 5000);
        } else setGate('removed');
        return;
      }
      if (e instanceof ApiError && e.status === 401) return setGate('signed-out');
      throw e;
    }
  }
  if (!ring) throw new Error('Kein Bereichs-Schlüssel');
  keyRing = ring;
  setGate('ok');
  const db = await SyncDb.open(DB_PREFIX + config.spaceId);
  const vs = createVaultSync({
    keys: ring,
    db,
    transport: httpTransport(config.spaceId, apiBase(isTauri), authHeaders),
    adapter: getActiveAdapter,
    schema: editorSchema,
    onNotice: (kind) => void onNotice(config.spaceId, kind),
  });
  const e = vs.engine;
  vaultSync = vs;
  engine = e;
  e.subscribe(() => {
    listeners.forEach((l) => l());
    // Der Server meldet „gelöscht“ (410): Der Bereich wurde mit „Cloud-Kopie löschen“ entfernt.
    if (e.getStatus().denied === 410) void handleGone(config.spaceId);
  });
  setSyncHooks(vs.hooks);
  await vs.start();
  relay = new ShareRelay({
    engine: e,
    canRelay: () => myRole === 'owner' || myRole === 'editor',
    transport: (id) => httpShareTransport(id, apiBase(isTauri), { relay: true, headers: authHeaders }),
  });
  relay.start();
  listeners.forEach((l) => l());
  void ownerDuties(config.spaceId);
  void pushCloudName(config.spaceId, ring);
}

async function onNotice(spaceId: string, kind: string) {
  if (kind === 'members') await ownerDuties(spaceId);
  if (kind === 'keys') await keyRing?.refresh?.(true);
}

/** Rolle ermitteln; Besitzer-Geräte geben wartende Mitglieder frei (nach Prüfung ihres Nachweises; nur Altbestand, es gibt keine Einladungen mehr). */
export async function ownerDuties(spaceId: string): Promise<{ approved: number; rejected: number } | null> {
  try {
    const me = await api<{ role: 'owner' | 'editor' | 'viewer' }>('GET', `/api/spaces/${encodeURIComponent(spaceId)}/me`);
    myRole = me.role;
    listeners.forEach((l) => l());
    void relay?.reconcile();
    if (me.role !== 'owner' || !keyRing) return null;
    const list = await fetchMembers(spaceId);
    // Ein Mitglied wurde entfernt, aber die Rotation fehlt noch (Gerät ging dazwischen offline): jetzt nachholen.
    if (list.needsRotation) await rotateKey(spaceId, keyRing);
    const r = await approvePending(spaceId, keyRing, list.needsRotation ? undefined : list);
    return { approved: r.approved.length, rejected: r.rejected.length };
  } catch (e) {
    if (e instanceof ApiError && e.status === 410) void handleGone(spaceId);
    else console.warn('Mitschrift Sync: Mitglieder prüfen', e);
    return null;
  }
}

// ---- Name des Vaults in der Cloud --------------------------------------------------------------------------------------------

const NAME_KEY = 'mitschrift:cloud-names';
const readNames = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(NAME_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
};
const rememberName = (spaceId: string, name: string) => localStorage.setItem(NAME_KEY, JSON.stringify({ ...readNames(), [spaceId]: name }));

/** Name des offenen Vaults (neu: Umbenennen, Ordner verschoben/umbenannt) verschlüsselt an den Bereich geben, wenn er sich geändert hat. */
async function pushCloudName(spaceId: string, ring: KeyRing, name = currentVaultName()) {
  if (readNames()[spaceId] === name) return;
  try {
    await putSpaceName(spaceId, ring, name);
    rememberName(spaceId, name);
  } catch (e) {
    // Offline oder nur Mitglied (nicht Besitzer): beim nächsten Start noch einmal.
    if (!(e instanceof ApiError) || e.status >= 500) return;
  }
}

/** App-Speicher-Vault umbenennen; ist er synchronisiert, geht der neue Name auch (verschlüsselt) in die Cloud. */
export async function renameVault(appVaultId: string, name: string): Promise<void> {
  renameAppVault(appVaultId, name);
  const spaceId = appVaultSpace(appVaultId);
  if (!spaceId || !betaEnabled()) return;
  try {
    const ring = spaceId === link?.spaceId && keyRing ? keyRing : await loadKeyRing(spaceId);
    if (ring) await pushCloudName(spaceId, ring, getAppVault(appVaultId)?.name ?? name);
  } catch {
    /* ohne Netz oder gesperrt: der Name geht beim nächsten Öffnen nach */
  }
}

// ---- Sync für einen Vault ein- und ausschalten ---------------------------------------------------------------------------------

const switchDeps: SwitchDeps = {
  createSpace: async (name) => (await createSpaceWithKey(name)).spaceId,
  async deleteSpace(spaceId) {
    try {
      await api('DELETE', `/api/spaces/${encodeURIComponent(spaceId)}`);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 404 && e.status !== 410)) throw e;
    }
  },
  destroyLocal: (spaceId) => SyncDb.destroy(DB_PREFIX + spaceId).catch(() => undefined),
};

function sameTarget(a: LinkTarget, b: LinkTarget | null): boolean {
  if (!b || a.kind !== b.kind) return false;
  return a.kind === 'app' ? a.id === (b as typeof a).id : !!a.path && a.path === (b as typeof a).path;
}

/**
 * Sync für einen Vault einschalten: Bereich auf dem Server anlegen (Anmeldung, entsperrte Schlüssel und ein Abo nötig – sonst wirft
 * der Aufruf `ApiError`, bei fehlendem Abo mit Status 403), den Vault verknüpfen. Ist es der offene Vault, startet der Sync sofort
 * und lädt alle Notizen hoch; sonst beim nächsten Öffnen. `name`: so heißt der Vault in der Cloud (verschlüsselt).
 */
export async function enableSyncFor(target: LinkTarget, name: string): Promise<SyncConfig> {
  const c = await enableFor(switchDeps, target, name);
  rememberName(c.spaceId, name);
  if (sameTarget(target, currentLinkTarget())) {
    setCurrentLink(c);
    void startSync();
  } else bump();
  return c;
}

export const enableSync = () => {
  const t = currentLinkTarget();
  if (!t) throw new Error('Es ist kein Vault offen.');
  return enableSyncFor(t, currentVaultName());
};

export type { CloudCopy } from './switch';

/**
 * Sync für einen Vault ausschalten; die Notizen auf diesem Gerät bleiben immer.
 *  - `keep`: Die Cloud-Kopie bleibt, andere Geräte synchronisieren weiter; dieses Gerät trennt sich nur.
 *  - `delete`: Der Bereich wird auf dem Server gelöscht (nur Besitzer). Andere Geräte behalten ihre lokalen Kopien und erfahren es beim
 *    nächsten Start („nicht mehr synchronisiert“, siehe `handleGone`).
 * Beim Löschen wird zuerst der Server gefragt: Schlägt das fehl, bleibt alles wie es ist.
 */
export async function disableSyncFor(target: LinkTarget, cloud: CloudCopy): Promise<void> {
  const isCurrent = sameTarget(target, currentLinkTarget());
  const was = await disableFor(switchDeps, target, cloud, () => isCurrent && stopSync());
  if (was === null) return;
  if (isCurrent) setCurrentLink(null);
  else bump();
}

export const disableSync = (cloud: CloudCopy) => {
  const t = currentLinkTarget();
  if (!t) throw new Error('Es ist kein Vault offen.');
  return disableSyncFor(t, cloud);
};

// ---- Cloud-Kopie wurde gelöscht ------------------------------------------------------------------------------------------------

const GONE_KEY = 'mitschrift:sync-gone';

/** Hinweis „Die Cloud-Kopie von … wurde gelöscht; der Vault ist nicht mehr synchronisiert“, bis er bestätigt wird. */
export interface GoneNotice {
  name: string;
  at: number;
}
const readGone = (): GoneNotice[] => {
  try {
    const v = JSON.parse(localStorage.getItem(GONE_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((n): n is GoneNotice => typeof n?.name === 'string' && typeof n?.at === 'number') : [];
  } catch {
    return [];
  }
};
let goneCache = readGone();
const writeGone = (list: GoneNotice[]) => {
  goneCache = list;
  localStorage.setItem(GONE_KEY, JSON.stringify(list));
  listeners.forEach((l) => l());
};
export const getGoneNotices = () => goneCache;
export const dismissGoneNotice = (at: number) => writeGone(goneCache.filter((n) => n.at !== at));
export function useGoneNotices(): GoneNotice[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => goneCache,
  );
}

let handlingGone = false;
/**
 * Der Server kennt den Bereich nicht mehr (410): Er wurde auf einem anderen Gerät mit „Cloud-Kopie löschen“ entfernt. Dieses Gerät
 * schaltet den Sync für den Vault lokal aus – die Notizen bleiben, der Vault gilt danach als „nicht mehr synchronisiert“.
 */
async function handleGone(spaceId: string) {
  if (handlingGone || getSyncConfig()?.spaceId !== spaceId) return;
  handlingGone = true;
  try {
    const name = currentVaultName();
    const t = currentLinkTarget();
    // Wie „Sync ausschalten, Cloud-Kopie behalten“: nur lokal trennen, kein Aufruf an den Server.
    if (t) await disableFor(switchDeps, t, 'keep', stopSync);
    setCurrentLink(null);
    writeGone([...goneCache, { name, at: Date.now() }]);
  } finally {
    handlingGone = false;
  }
}

// ---- Cloud-Vaults auf einem weiteren Gerät -------------------------------------------------------------------------------------

/** Die eigenen synchronisierten Vaults des Kontos, die auf diesem Gerät noch nicht angelegt sind (nach Anmeldung und Entsperren). */
export async function listCloudVaults(): Promise<CloudVault[]> {
  if (getKeyState() !== 'ready') return [];
  const { spaces } = await api<{ spaces: ServerSpace[] }>('GET', '/api/spaces');
  return buildCloudList(spaces, linkedSpaceIds(), (id) => loadKeyRing(id));
}

/** Cloud-Vault im App-Speicher öffnen: neuer App-Speicher-Vault mit Sync an, danach Neuladen – die Notizen kommen vom Server. */
export async function openCloudInAppStorage(v: CloudVault): Promise<void> {
  const info = createAppVault(v.name);
  try {
    await writeLink({ kind: 'app', id: info.id }, { spaceId: v.spaceId });
    setActiveAppVault(info.id);
  } catch (e) {
    await removeAppVault(info.id).catch(() => undefined);
    throw e;
  }
  rememberName(v.spaceId, v.name);
  await openAppVault(info.id);
}

/** App-Speicher-Vault entfernen: lokale Daten löschen und die Sync-Verknüpfung dieses Geräts aufgeben. Die Cloud-Kopie bleibt (sie erscheint wieder unter „In der Cloud“). */
export async function removeAppVaultAndLink(id: string): Promise<void> {
  const spaceId = appVaultSpace(id);
  await removeAppVault(id);
  if (spaceId) {
    await writeLink({ kind: 'app', id }, null);
    await switchDeps.destroyLocal(spaceId);
    bump();
  }
}

/** Nur für Ordner, die gerade nicht offen sind (Vault-Verwaltung): Zugriff auf `.mitschrift/sync.json` per Pfad (nur in der App). */
export function folderLinkFor(path: string): LinkTarget {
  const load = async () => {
    const { tauriFs } = await import('@/storage/vault/tauriFs');
    return tauriFs(path);
  };
  return {
    kind: 'folder',
    path,
    adapter: {
      readSyncLink: async () => (await import('@/storage/vault/folderAdapter')).readSyncLinkFile(await load()),
      writeSyncLink: async (l) => (await import('@/storage/vault/folderAdapter')).writeSyncLinkFile(await load(), l),
    },
  };
}

export function joinSpace(spaceId: string) {
  const t = currentLinkTarget();
  if (!t) return Promise.resolve();
  return writeLink(t, { spaceId }).then(() => setCurrentLink({ spaceId }));
}

// ---- Beitritt (Altbestand): Einladungslink aus der Zeit vor „Sync je Vault“ -----------------------------------------------------
// Einladungen lassen sich nicht mehr erstellen (Teams kommen später); ein alter Link funktioniert weiter für das eigene Konto.

// Nur für diesen Tab (sessionStorage): überlebt Weiterleitungen und Neuladen, liegt aber nicht dauerhaft auf der Platte.
const PENDING_KEY = 'mitschrift:sync-join';

/** Beitritt vormerken; er läuft weiter, sobald jemand angemeldet und entsperrt ist (auch nach OAuth-Weiterleitung). */
export function setPendingJoin(link: SyncLink) {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(link));
}

export function getPendingJoin(): SyncLink | null {
  try {
    const l = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null');
    return l?.spaceId && l?.invite && l?.inviteSecret ? l : null;
  } catch {
    return null;
  }
}

export type JoinResult =
  | { kind: 'none' | 'needs-login' | 'needs-keys' }
  | { kind: 'joined'; waiting: boolean }
  | { kind: 'error'; message: string };

export async function completePendingJoin(): Promise<JoinResult> {
  const p = getPendingJoin();
  if (!p) return { kind: 'none' };
  if (!(await currentUser())) return { kind: 'needs-login' };
  if ((await refreshKeyState()) !== 'ready') return { kind: 'needs-keys' };
  let waiting = false;
  try {
    const r = await acceptInviteWithProof(p.invite, p.inviteSecret);
    if (r.spaceId !== p.spaceId) throw new ApiError(400, 'Die Einladung gehört nicht zu diesem Link.');
    waiting = r.status === 'pending_key';
  } catch (e) {
    sessionStorage.removeItem(PENDING_KEY);
    const message =
      e instanceof ApiError && e.status === 403 ? 'Du bist kein Mitglied dieses Bereichs. Bitte um einen neuen Einladungslink.' : e instanceof Error ? e.message : 'Der Beitritt hat nicht geklappt.';
    return { kind: 'error', message };
  }
  sessionStorage.removeItem(PENDING_KEY);
  await joinSpace(p.spaceId);
  return { kind: 'joined', waiting };
}

/** Engine und Link-Relay anhalten (z. B. wenn der Sync-Schalter ausgeht oder der Vault getrennt wird). Notizen, Konto und Schlüssel bleiben; `startSync()` setzt wieder auf. */
export function stopSync() {
  relay?.stop();
  relay = null;
  vaultSync?.stop();
  vaultSync = null;
  engine = null;
  keyRing = null;
  starting = null;
  clearTimeout(waitTimer);
  setSyncHooks(null);
  listeners.forEach((l) => l());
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

export function useSyncGate(): SyncGate {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => gate,
  );
}

export function useMyRole() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => myRole,
  );
}

// ---- Link-Freigaben ----------------------------------------------------------------------------------------------------

/** Adresse, die man weitergibt: in der App immer die Web-Adresse (nicht die lokale), sonst die der Seite. */
export const shareOrigin = () => linkOrigin(isTauri);

export const shareLinkFor = (shareId: string, e: ShareEntry) => buildShareUrl({ shareId, key: e.key, writeSecret: e.writeSecret }, shareOrigin());

/**
 * Link-Freigabe für eine Notiz erstellen (lesen oder bearbeiten). Der Server legt nur die Zeile an (Abo des Bereichs-Besitzers nötig);
 * Schlüssel und Schreib-Geheimnis landen verschlüsselt im Index des Bereichs, damit alle Geräte vermitteln und widerrufen können.
 */
export async function createShareLink(noteId: string, role: ShareRole): Promise<{ shareId: string; url: string }> {
  const config = getSyncConfig();
  if (!engine || !config) throw new Error('Der Sync läuft noch nicht.');
  await engine.ready;
  if (!engine.hasNote(noteId)) throw new Error('Diese Notiz ist noch nicht synchronisiert. Versuche es gleich noch einmal.');
  const c = newShareCredentials(role);
  await api('POST', `/api/spaces/${encodeURIComponent(config.spaceId)}/shares`, { id: c.shareId, ...(c.writeSecret ? { writeHash: await hashWriteSecret(c.writeSecret) } : {}) });
  const entry: ShareEntry = { noteId, key: c.key, role, createdAt: Date.now(), ...(c.writeSecret ? { writeSecret: c.writeSecret } : {}) };
  addShareEntry(engine.index, c.shareId, entry);
  void relay?.reconcile();
  return { shareId: c.shareId, url: shareLinkFor(c.shareId, entry) };
}

/** Link widerrufen: Der Server sperrt ihn sofort und leert den Raum, danach verschwindet der Eintrag aus dem Index. */
export async function revokeShareLink(shareId: string): Promise<void> {
  if (!engine) throw new Error('Der Sync läuft noch nicht.');
  try {
    await api('DELETE', `/api/shares/${encodeURIComponent(shareId)}`);
  } catch (e) {
    // Gibt es sie auf dem Server nicht (mehr), soll der Eintrag trotzdem weg.
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
  }
  removeShareEntry(engine.index, shareId);
  void relay?.reconcile();
}

/** Aktive Link-Freigaben einer Notiz (aktualisiert sich, wenn andere Geräte Links erstellen oder widerrufen). */
export function useNoteShares(noteId: string): { shareId: string; entry: ShareEntry }[] {
  const status = useSyncStatus();
  const [list, setList] = useState<{ shareId: string; entry: ShareEntry }[]>([]);
  const running = status.conn !== 'off';
  useEffect(() => {
    const e = engine;
    if (!e || !running) return setList([]);
    const read = () => setList(listShares(e.index).filter((s) => s.entry.noteId === noteId).sort((a, b) => a.entry.createdAt - b.entry.createdAt));
    read();
    return observeShares(e.index, read);
  }, [noteId, running]);
  return list;
}
