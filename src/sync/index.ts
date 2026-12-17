import { useEffect, useState, useSyncExternalStore } from 'react';
import { setSyncHooks } from '@/storage';
import { idbAdapter } from '@/storage/idbAdapter';
import { getVaultState } from '@/storage/vault';
import { ApiError, api, authHeaders } from '@/account/client';
import { getKeyState, refreshKeyState } from '@/account/keyState';
import { currentUser } from '@/account/useSession';
import { isTauri } from '@/platform';
import { betaEnabled } from './beta';
import { createApplier, createHooks } from './bridge';
import { KeyRing } from './crypto';
import { SyncDb } from './db';
import { SyncEngine, type SyncStatus } from './engine';
import { acceptInviteWithProof, approvePending, createInvite, createSpaceWithKey, fetchMembers, loadKeyRing, migrateLegacySecret, removeMemberAndRotate, rotateKey } from './spaceKeys';
import { ShareRelay, addShareEntry, listShares, observeShares, removeShareEntry } from './shareRelay';
import { buildShareUrl, hashWriteSecret, httpShareTransport, newShareCredentials, type ShareEntry, type ShareRole } from './share';
import { apiBase, httpTransport, linkOrigin } from './transport';

const CONFIG_KEY = 'mitschrift:sync';
const DB_PREFIX = 'mitschrift-sync:';

/** Lokale Einstellung: nur die Bereichs-ID. `secret` ist Altbestand aus Phase 1 und wird beim ersten Start auf den Server migriert. */
export interface SyncConfig {
  spaceId: string;
  secret?: string;
}

export function getSyncConfig(): SyncConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null');
    return c?.spaceId ? { spaceId: c.spaceId, ...(c.secret ? { secret: c.secret } : {}) } : null;
  } catch {
    return null;
  }
}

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
  return betaEnabled() && !!getSyncConfig() && getVaultState().kind === 'browser';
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
function dropLegacySecret(c: SyncConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ spaceId: c.spaceId }));
}

async function doStart() {
  const config = getSyncConfig();
  if (!config || engine || getVaultState().kind !== 'browser') return;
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
      dropLegacySecret(config);
    } catch (e) {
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
      if (e instanceof ApiError && e.status === 403) {
        const me = await api<{ status: string }>('GET', `/api/spaces/${encodeURIComponent(config.spaceId)}/me`).catch(() => null);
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
  const e: SyncEngine = new SyncEngine({
    keys: ring,
    db,
    transport: httpTransport(config.spaceId, apiBase(isTauri), authHeaders),
    applier: createApplier(() => e),
    schema: editorSchema,
    // Erst nach dem ersten Abgleich: nur Notizen, die der Bereich noch nicht kennt, werden hochgeladen.
    listNotes: () => idbAdapter.listNotes(),
    onNotice: (kind) => void onNotice(config.spaceId, kind),
  });
  engine = e;
  e.subscribe(() => listeners.forEach((l) => l()));
  setSyncHooks(createHooks(() => e));
  await e.start();
  relay = new ShareRelay({
    engine: e,
    canRelay: () => myRole === 'owner' || myRole === 'editor',
    transport: (id) => httpShareTransport(id, apiBase(isTauri), { relay: true, headers: authHeaders }),
  });
  relay.start();
  listeners.forEach((l) => l());
  void ownerDuties(config.spaceId);
}

async function onNotice(spaceId: string, kind: string) {
  if (kind === 'members') await ownerDuties(spaceId);
  if (kind === 'keys') await keyRing?.refresh?.(true);
}

/** Rolle ermitteln; Besitzer-Geräte geben wartende Mitglieder frei (nach Prüfung ihres Nachweises). */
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
    console.warn('Mitschrift Sync: Mitglieder prüfen', e);
    return null;
  }
}

/** Neuen Bereich auf dem Server anlegen (Anmeldung und entsperrte Schlüssel nötig); das Gerät lädt danach alle Notizen hoch. */
export async function createSpace(): Promise<SyncConfig> {
  const { spaceId } = await createSpaceWithKey();
  const c = { spaceId };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  return c;
}

/** Einladungslink für andere (nur Besitzer): Das Einladungs-Geheimnis geht verschlüsselt an den Server, der Bereichs-Schlüssel nie. */
export async function createInviteLink(c: SyncConfig, role: 'editor' | 'viewer'): Promise<string> {
  if (!keyRing) throw new Error('Der Sync läuft noch nicht.');
  const { token, inviteSecret } = await createInvite(c.spaceId, keyRing, role);
  return buildInviteLink({ spaceId: c.spaceId, invite: token, inviteSecret });
}

/** Besitzer: Mitglied entfernen. Der Server sperrt es sofort aus, dieses Gerät rotiert den Schlüssel. */
export async function removeMember(spaceId: string, userId: string): Promise<void> {
  if (!keyRing) throw new Error('Der Sync läuft noch nicht.');
  await removeMemberAndRotate(spaceId, userId, keyRing);
}

export function joinSpace(spaceId: string) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ spaceId }));
}

// ---- Beitritt: erst anmelden und entsperren, dann Einladung einlösen --------------------------------------------------------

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
  joinSpace(p.spaceId);
  return { kind: 'joined', waiting };
}

/** Konto auf einem weiteren Gerät: Bereiche, in denen man schon Mitglied ist, hier verbinden (Schlüssel kommen vom Server). */
export async function listMySpaces() {
  return (await api<{ spaces: { id: string; role: string; status: string }[] }>('GET', '/api/spaces')).spaces;
}

/** Engine und Link-Relay anhalten (z. B. wenn der Sync-Schalter ausgeht). Notizen, Konfiguration, Konto und Schlüssel bleiben; `startSync()` setzt wieder auf. */
export function stopSync() {
  relay?.stop();
  relay = null;
  engine?.stop();
  engine = null;
  keyRing = null;
  starting = null;
  clearTimeout(waitTimer);
  setSyncHooks(null);
  listeners.forEach((l) => l());
}

/** Sync auf diesem Gerät beenden; lokale Notizen bleiben, der lokale Sync-Zustand wird gelöscht. */
export async function leaveSpace() {
  const c = getSyncConfig();
  stopSync();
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
