import { useSyncExternalStore } from 'react';
import { getActiveAdapter, setSyncHooks } from '@/storage';
import { activeAppVaultId, createAppVault, getAppVault, removeAppVault, renameAppVault, setActiveAppVault } from '@/storage/appVaults';
import { getFolderAdapter, getVaultState, openAppVault } from '@/storage/vault';
import { ApiError, api, authHeaders } from '@/account/client';
import { getKeyState, refreshKeyState } from '@/account/keyState';
import { currentUser } from '@/account/useSession';
import { isTauri } from '@/platform';
import { choiceDialog } from '@/ui/Dialog';
import { betaEnabled } from './beta';
import { KeyRing } from './crypto';
import { SyncDb } from './db';
import type { SyncEngine, SyncStatus } from './engine';
import { buildCloudList, type CloudVault, type ServerSpace } from './cloudVaults';
import { acceptInviteWithProof, approvePending, createSpaceWithKey, fetchMembers, loadKeyRing, migrateLegacySecret, putSpaceName, rotateKey } from './spaceKeys';
import { keepSharesLocally, setSharingEngine } from './sharing';
import { apiBase, httpTransport, linkOrigin } from './transport';
import { disableFor, enableFor, type CloudCopy, type SwitchDeps } from './switch';
import { createVaultSync, type VaultSync } from './vaultSync';
import { appVaultSpace, linkedSpaceIds, readLink, writeLink, LinkReadError, type LinkTarget, type SyncConfig } from './vaultLink';

export type { SyncConfig } from './vaultLink';

const DB_PREFIX = 'mitschrift-sync:';

// ---- Verknüpfung des offenen Vaults mit einem Bereich ------------------------------------------------------------------------
// Sync ist eine Option je Vault (siehe vaultLink.ts). Die Verknüpfung des *offenen* Vaults wird beim Start gelesen (`loadVaultLink`)
// und danach synchron aus dem Zwischenspeicher geliefert.

let link: SyncConfig | null = null;
/** Die Verknüpfung des offenen Vaults ließ sich nicht lesen: der Vault gilt dann *nicht* als „Sync aus“ (siehe `loadVaultLink`). */
let linkError: LinkReadError | null = null;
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
  linkError = null;
  link = null;
  if (t) {
    try {
      link = await readLink(t);
    } catch (err) {
      // Nicht „kein Sync“: Fehler merken, der Sync bleibt aus und „Sync einschalten“ legt keinen neuen Bereich an.
      console.error('Mitschrift Sync: Verknüpfung nicht lesbar', err);
      linkError = err instanceof LinkReadError ? err : new LinkReadError(err);
    }
  }
  bump();
  return link;
}

/** Fehler, wenn die Sync-Verknüpfung des offenen Vaults nicht gelesen werden konnte (`null`: alles in Ordnung). */
export const getLinkError = () => linkError;
export function useLinkError(): LinkReadError | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => linkError,
  );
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

export const getRing = () => keyRing;
export const getMyRole = () => myRole;

/** Beim Start aufrufen, nachdem der Speicherort feststeht. Ohne Anmeldung/Entsperren bleibt der Sync aus; erneut aufrufen, wenn sich das ändert. */
export function startSync(): Promise<void> {
  if (!betaEnabled()) return Promise.resolve();
  // Noch nichts zu starten (kein Vault mit Sync offen): nicht als „gestartet“ merken, sonst bliebe ein späteres Einschalten ohne Wirkung.
  if (!engine && (!getSyncConfig() || !runnableKind())) return Promise.resolve();
  const gen = generation;
  starting ??= doStart().catch((err) => {
    if (gen !== generation) return; // inzwischen angehalten: der Fehler gehört zu einem Lauf, den es nicht mehr gibt
    starting = null;
    console.error('Mitschrift Sync:', err);
    setGate('error');
  });
  return starting;
}
let starting: Promise<void> | null = null;
/** Zählt `stopSync()`-Aufrufe: Ein Start, der währenddessen lief, bricht ab und räumt auf (siehe `doStart`). */
let generation = 0;
let waitTimer: ReturnType<typeof setTimeout> | undefined;

/** Das Geheimnis aus Phase 1 aus dem lokalen Speicher entfernen (es liegt jetzt verpackt auf dem Server). */
async function dropLegacySecret(c: SyncConfig) {
  const t = currentLinkTarget();
  if (!t || getSyncConfig()?.spaceId !== c.spaceId) return;
  await writeLink(t, { spaceId: c.spaceId });
  setCurrentLink({ spaceId: c.spaceId });
}

async function doStart() {
  const gen = generation;
  const config = getSyncConfig();
  if (!config || engine || !runnableKind()) return;
  /** Wurde der Sync inzwischen angehalten oder der Vault anders verknüpft? Dann gilt nichts von dem, was dieser Start in der Hand hat. */
  const stale = () => gen !== generation || getSyncConfig()?.spaceId !== config.spaceId;
  /** Start abgeben, damit ein späteres `startSync()` wieder laufen darf – nicht, wenn `stopSync` das schon getan hat (ein neuer Start könnte laufen). */
  const release = () => {
    if (gen === generation) starting = null;
  };
  const ks = getKeyState() === 'unknown' ? await refreshKeyState() : getKeyState();
  if (stale()) return release();
  if (ks !== 'ready') {
    release();
    return setGate(ks === 'signed-out' ? 'signed-out' : 'locked');
  }
  // Altbestand: Geheimnis aus dem lokalen Speicher als Version 1 für dieses Konto auf den Server legen.
  let legacy: KeyRing | null = null;
  if (config.secret) {
    try {
      await migrateLegacySecret(config.spaceId, config.secret);
      await dropLegacySecret(config);
    } catch (e) {
      if (stale()) return release();
      if (e instanceof ApiError && e.status === 410) {
        release();
        return void (await handleGone(config.spaceId));
      }
      if (!(e instanceof ApiError) || e.status >= 500) {
        // Kein Netz o. Ä.: heute mit dem alten Geheimnis weiterarbeiten, die Migration später wiederholen.
        legacy = await KeyRing.fromSecrets({ 1: config.secret });
      } else console.error('Mitschrift Sync: Migration', e);
    }
    if (stale()) return release();
  }
  let ring = legacy;
  if (!ring) {
    try {
      ring = await loadKeyRing(config.spaceId);
    } catch (e) {
      if (stale()) return release();
      release();
      // Der Bereich wurde auf einem anderen Gerät gelöscht („Cloud-Kopie löschen“): hier lokal ausschalten, Notizen bleiben.
      if (e instanceof ApiError && e.status === 410) return void (await handleGone(config.spaceId));
      if (e instanceof ApiError && e.status === 403) {
        let gone = false;
        const me = await api<{ status: string }>('GET', `/api/spaces/${encodeURIComponent(config.spaceId)}/me`).catch((err) => {
          gone = err instanceof ApiError && err.status === 410;
          return null;
        });
        if (stale()) return;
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
    if (stale()) return release();
  }
  if (!ring) throw new Error('Kein Bereichs-Schlüssel');
  const db = await SyncDb.open(DB_PREFIX + config.spaceId);
  if (stale()) {
    db.close();
    return release();
  }
  keyRing = ring;
  setGate('ok');
  const vs = createVaultSync({
    keys: ring,
    db,
    transport: httpTransport(config.spaceId, apiBase(isTauri), authHeaders),
    adapter: getActiveAdapter,
    schema: editorSchema,
    onNotice: (kind) => void onNotice(config.spaceId, kind),
    // Nur Ordner: Dateien können von außen (oder bei geschlossener App) verschwinden; bei vielen auf einmal wird gefragt.
    trackVanished: getVaultState().kind === 'folder',
    confirmVanished: askAboutVanished,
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
  if (stale()) {
    // Während des Starts angehalten (oder anders verknüpft): alles Geöffnete wieder schließen; `stopSync` hat den Rest schon getan.
    vs.stop();
    if (engine === e) {
      engine = null;
      vaultSync = null;
      keyRing = null;
      setSyncHooks(null);
      setSharingEngine(null);
    }
    release();
    listeners.forEach((l) => l());
    return;
  }
  // Teilen läuft unabhängig vom Sync; mit Sync liegen Liste und Notizen der Freigaben im Bereich (alle Geräte vermitteln).
  setSharingEngine(e);
  listeners.forEach((l) => l());
  void ownerDuties(config.spaceId);
  void pushCloudName(config.spaceId, ring);
}

/** Auffällig viele Notizen sind aus dem Ordner verschwunden: Nicht einfach überall löschen, sondern fragen. */
async function askAboutVanished({ count, total }: { count: number; total: number }): Promise<'restore' | 'delete'> {
  const choice = await choiceDialog(
    `${count} von ${total} Notizen fehlen plötzlich in diesem Ordner. Wurde der Ordner verschoben oder ist das Laufwerk nicht eingehängt?\nWenn du sie gelöscht hast, kannst du das für alle Geräte übernehmen – sonst holt Mitschrift sie aus der Cloud zurück.`,
    [
      { value: 'restore', label: 'Aus der Cloud wiederherstellen (empfohlen)' },
      { value: 'delete', label: `Löschen auf allen Geräten übernehmen (${count} Notizen)`, danger: true },
    ],
    { cancelLabel: 'Später (nichts ändern)' },
  );
  // Abbrechen heißt: nichts löschen. Wiederherstellen ist die sichere Seite.
  return choice === 'delete' ? 'delete' : 'restore';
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
  async spaceExists(spaceId) {
    // Wirft ohne Netz: dann wird bewusst kein neuer Bereich angelegt (das würde den Vault von seiner Cloud-Kopie trennen).
    const { spaces } = await api<{ spaces: ServerSpace[] }>('GET', '/api/spaces');
    return spaces.some((s) => s.id === spaceId && s.role === 'owner' && s.status === 'active');
  },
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
  // Ließ sich die Verknüpfung nicht lesen, steht „kein Sync“ nur scheinbar da: `enableFor` liest neu und wirft, solange es nicht geht.
  const { reconnected: _r, ...c } = await enableFor(switchDeps, target, name);
  rememberName(c.spaceId, name);
  if (sameTarget(target, currentLinkTarget())) {
    linkError = null;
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
  // Freigaben, die im Bereich lagen, bleiben auf diesem Gerät erhalten.
  if (isCurrent) await keepSharesLocally().catch(() => undefined);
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
    await keepSharesLocally().catch(() => undefined);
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
  // Die Verknüpfung erst lösen, wenn die Datenbank wirklich gelöscht ist (`removeAppVault` wirft sonst, z. B. bei offenem Vault).
  await removeAppVault(id);
  if (spaceId) {
    await writeLink({ kind: 'app', id }, null);
    await switchDeps.destroyLocal(spaceId);
    bump();
  }
}

/** Ungesendete Änderungen eines (nicht offenen) App-Speicher-Vaults mit Sync: Anzahl, `0` ohne Sync oder ohne Wartendes, `null` wenn sich das nicht klären lässt. */
export async function pendingChangesOfAppVault(id: string): Promise<number | null> {
  const spaceId = appVaultSpace(id);
  if (!spaceId) return 0;
  if (id === activeAppVaultId() && engine) return engine.getStatus().pending;
  try {
    const db = await SyncDb.open(DB_PREFIX + spaceId);
    try {
      return await db.outboxCount();
    } finally {
      db.close();
    }
  } catch {
    return null;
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
      readKeptSpace: async () => (await import('@/storage/vault/folderAdapter')).readKeptSpaceFile(await load()),
      writeKeptSpace: async (id) => (await import('@/storage/vault/folderAdapter')).writeKeptSpaceFile(await load(), id),
    },
  };
}

export async function joinSpace(spaceId: string) {
  const t = currentLinkTarget();
  if (!t) return;
  // Ein Bereich gehört zu genau einem Vault je Gerät: zwei Vaults mit demselben Bereich würden sich gegenseitig überschreiben.
  if (linkedSpaceIds().has(spaceId) && getSyncConfig()?.spaceId !== spaceId) {
    throw new Error('Dieser Bereich ist auf diesem Gerät schon mit einem anderen Vault verbunden.');
  }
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
  try {
    await joinSpace(p.spaceId);
  } catch (e) {
    return { kind: 'error', message: e instanceof Error ? e.message : 'Der Beitritt hat nicht geklappt.' };
  }
  return { kind: 'joined', waiting };
}

/** Engine und Link-Relay anhalten (z. B. wenn der Sync-Schalter ausgeht oder der Vault getrennt wird). Notizen, Konto und Schlüssel bleiben; `startSync()` setzt wieder auf. */
export function stopSync() {
  generation++;
  vaultSync?.stop();
  vaultSync = null;
  engine = null;
  keyRing = null;
  starting = null;
  clearTimeout(waitTimer);
  setSyncHooks(null);
  listeners.forEach((l) => l());
  // Ohne Engine liegen die Freigaben wieder auf diesem Gerät.
  setSharingEngine(null);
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
