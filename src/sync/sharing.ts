/**
 * Teilen je Notiz/Ordner, unabhängig vom Sync (siehe docs/sync-konzept.md, „Teilen“).
 *
 * Der offene Vault hat eine Liste seiner Freigaben (`ShareRegistry`: im Index des Bereichs, wenn der Vault Sync hat, sonst lokal) und eine
 * Quelle für die Notizen (`NoteSource`: Sync-Engine oder `LocalNotes`). Das Gerät, auf dem der Vault offen ist, vermittelt zwischen
 * Notizen und Freigabe-Räumen (`ShareRelay`). Dieses Modul ist die Schicht dazwischen und zur Oberfläche: anlegen, einladen, Rolle, entfernen
 * mit Schlüssel-Rotation, Link-Zugriff, „Mit mir geteilt“.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ApiError, api, authHeaders } from '@/account/client';
import { accountKeyPair, getKeyState } from '@/account/keyState';
import { currentUser } from '@/account/useSession';
import { isTauri } from '@/platform';
import { getActiveAdapter } from '@/storage';
import { emitExternalChange } from '@/storage/changes';
import { activeAppVaultId } from '@/storage/appVaults';
import { getFolderAdapter, getVaultState } from '@/storage/vault';
import { betaEnabled } from './beta';
import { fromBase64Url, generateSecret, generateSpaceId } from './crypto';
import { SyncDb } from './db';
import type { OpenNote, SyncEngine } from './engine';
import { LocalNotes } from './localNotes';
import { engineSource, subtreeIds, type NoteSource } from './noteSource';
import {
  buildInvitedUrl,
  buildShareUrl,
  entryAccess,
  entryKind,
  entryVersion,
  hashWriteSecret,
  httpShareTransport,
  type MemberRole,
  type ShareAccess,
  type ShareEntry,
  type ShareKind,
} from './share';
import { KeyChangedError, decryptShareTitle, encryptShareTitle, openShareKey, openShareKeyFrom, pinKey, sealShareKey, trustKey } from './shareKeys';
import { ShareRelay } from './shareRelay';
import { appVaultRegistryStorage, copyEntries, indexRegistry, localRegistry, moveEntries, type RegistryStorage, type ShareItem, type ShareRegistry } from './shareRegistry';
import { apiBase, linkOrigin } from './transport';

// ---- Zustand des offenen Vaults ----------------------------------------------------------------------------------------------

interface Ctx {
  registry: ShareRegistry;
  /** Sync-Engine als Quelle, sonst erst beim ersten Teilen angelegt (`LocalNotes`). */
  source: NoteSource | null;
  local: LocalNotes | null;
  relay: ShareRelay | null;
  offs: (() => void)[];
  engine: SyncEngine | null;
  key: string;
}

let ctx: Ctx | null = null;
let engineRef: SyncEngine | null = null;
let token = 0;
let version = 0;
const listeners = new Set<() => void>();
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const schemaOf = () => import('@tiptap/core').then(async (core) => core.getSchema((await import('@/editor/extensions')).noteExtensions));

function vaultKey(): string | null {
  const st = getVaultState();
  if (st.kind === 'browser') return `app-${activeAppVaultId()}`;
  if (st.kind === 'folder') return `folder-${st.path ?? st.name}`;
  return null;
}

function registryStorage(): RegistryStorage | null {
  const st = getVaultState();
  if (st.kind === 'browser') return appVaultRegistryStorage(activeAppVaultId());
  const f = getFolderAdapter();
  if (st.kind === 'folder' && f) return { read: () => f.readSharesFile(), write: (t) => f.writeSharesFile(t) };
  return null;
}

/** Sync-Engine des offenen Vaults (oder `null`): Liste und Notizen kommen dann aus dem Bereich. */
export function setSharingEngine(e: SyncEngine | null) {
  engineRef = e;
  void startSharing();
}

/** Beim Start, nach Anmeldung und wenn sich der Sync-Zustand ändert. Mehrfach aufrufbar. */
export async function startSharing(): Promise<void> {
  const my = ++token;
  if (!betaEnabled()) return stopSharing();
  const key = vaultKey();
  const storage = registryStorage();
  if (!key || !storage) return stopSharing();
  if (ctx && ctx.engine === engineRef && ctx.key === key) {
    // Zustand passt schon: nur die Vermittlung neu prüfen (z. B. nach der Anmeldung).
    void ctx.relay?.reconcile();
    void ownerDuties();
    return;
  }
  stopSharing(false);
  const local = await localRegistry(storage);
  if (my !== token) return;
  let registry: ShareRegistry = local;
  let source: NoteSource | null = null;
  const engine = engineRef;
  if (engine) {
    await engine.ready;
    if (my !== token) return;
    registry = indexRegistry(engine.index);
    // Der Vault hat jetzt Sync: lokale Einträge wandern in den Bereich (alle Geräte des Kontos vermitteln dann).
    moveEntries(local, registry);
    source = engineSource(engine);
  }
  const cur: Ctx = { registry, source, local: null, relay: null, offs: [], engine, key };
  ctx = cur;
  // Ohne Freigaben bleibt alles aus (kein Aufbau für Vaults, die nichts teilen).
  cur.offs.push(
    registry.observe(() => {
      if (!cur.relay && registry.list().length) void activate(cur);
      bump();
    }),
  );
  if (registry.list().length) void activate(cur);
  bump();
  void ownerDuties();
}

/** `SyncDb` wird erst bei der ersten Benutzung geöffnet (nur Vaults mit Freigaben brauchen sie). */
class SyncDbLazy implements Pick<SyncDb, 'getDoc' | 'putDoc'> {
  private p: Promise<SyncDb> | null = null;
  constructor(private key: string) {}
  private db() {
    return (this.p ??= SyncDb.open(`mitschrift-share:${this.key}`));
  }
  async getDoc(k: string) {
    return (await this.db()).getDoc(k);
  }
  async putDoc(k: string, st: Uint8Array) {
    return (await this.db()).putDoc(k, st);
  }
}

async function activate(c: Ctx) {
  await ensureSource(c);
  if (ctx === c) ensureRelay(c);
}

export function stopSharing(notify = true) {
  const c = ctx;
  ctx = null;
  if (!c) return;
  c.offs.forEach((f) => f());
  c.relay?.stop();
  c.local?.stop();
  if (notify) bump();
}

/** Vor dem Ausschalten des Syncs: Einträge des Bereichs auf dieses Gerät kopieren (die Cloud-Kopie behält sie). */
export async function keepSharesLocally(): Promise<void> {
  const storage = registryStorage();
  if (!storage || !ctx || !engineRef) return;
  copyEntries(ctx.registry, await localRegistry(storage));
}

/** Registry des offenen Vaults (für Tests und Oberfläche); `null`, wenn kein Vault offen oder Teilen aus. */
export const getRegistry = () => ctx?.registry ?? null;
export const getSharingSource = () => ctx?.source ?? null;

/** Für Tests: Zustand direkt setzen. */
export function _setSharingForTest(c: { registry: ShareRegistry; source: NoteSource; relay?: ShareRelay | null } | null) {
  ctx = c ? { registry: c.registry, source: c.source, local: null, relay: c.relay ?? null, offs: [c.registry.observe(bump)], engine: null, key: 'test' } : null;
  bump();
}

// ---- Abfragen für die Oberfläche ----------------------------------------------------------------------------------------------

export interface ItemShare {
  /** Freigabe dieser Notiz. */
  own: ShareItem | null;
  /** Freigabe eines Ordners weiter oben, die diese Notiz einschließt. */
  via: (ShareItem & { title: string }) | null;
}

export function shareOfNote(noteId: string): ItemShare {
  const c = ctx;
  if (!c) return { own: null, via: null };
  const items = c.registry.list();
  const own = items.find((i) => i.entry.noteId === noteId) ?? null;
  let via: ItemShare['via'] = null;
  if (!own && c.source) {
    for (const i of items) {
      if (entryKind(i.entry) !== 'folder') continue;
      if (c.source.hasNote(i.entry.noteId) && subtreeIds(c.source, i.entry.noteId).includes(noteId)) {
        via = { ...i, title: c.source.getMeta(i.entry.noteId)?.title ?? '' };
        break;
      }
    }
  }
  return { own, via };
}

/** Wird die Notiz geteilt (selbst oder über einen Ordner)? */
export const isShared = (noteId: string) => {
  const s = shareOfNote(noteId);
  return !!(s.own || s.via);
};

/** Vault ohne Sync und die Notiz wird geteilt: der Editor hängt dann direkt am geteilten Dokument (keine Sprünge bei Änderungen von außen). */
export const sharedLocally = (noteId: string) => !!ctx && !ctx.engine && isShared(noteId);

export async function openSharedForEditor(noteId: string): Promise<OpenNote | null> {
  const c = ctx;
  if (!c || c.engine || !isShared(noteId)) return null;
  await ensureSource(c);
  if (ctx !== c || !c.local) return null;
  return c.local.openNote(noteId, { editor: true });
}

export function useItemShare(noteId: string): ItemShare {
  const v = useSyncExternalStore(subscribe, () => version);
  const [state, setState] = useState<ItemShare>(() => shareOfNote(noteId));
  useEffect(() => setState(shareOfNote(noteId)), [noteId, v]);
  return state;
}

/** Alle Freigaben des offenen Vaults. */
export function useVaultShares(): ShareItem[] {
  const v = useSyncExternalStore(subscribe, () => version);
  const [list, setList] = useState<ShareItem[]>([]);
  useEffect(() => setList(ctx?.registry.list() ?? []), [v]);
  return list;
}

// ---- Eigene Freigaben --------------------------------------------------------------------------------------------------------

const requireCtx = async (): Promise<Ctx> => {
  if (!ctx) await startSharing();
  if (!ctx) throw new Error('Es ist kein Vault offen.');
  return ctx;
};

/** Quelle sicherstellen (auch wenn noch keine Freigabe da ist): für das erste Teilen im Vault ohne Sync. */
async function ensureSource(c: Ctx): Promise<NoteSource> {
  if (!c.source) {
    c.local = new LocalNotes({ adapter: getActiveAdapter, schema: schemaOf, db: new SyncDbLazy(c.key) });
    c.source = c.local;
  }
  await c.source.ready;
  return c.source;
}

function ensureRelay(c: Ctx) {
  if (c.relay || !c.source) return;
  c.relay = new ShareRelay({
    source: c.source,
    registry: c.registry,
    canRelay: () => getKeyState() === 'ready',
    transport: (id) => httpShareTransport(id, apiBase(isTauri), { relay: true, headers: authHeaders }),
    onTitle: (id, entry, title) => void pushTitle(id, entry, title),
  });
  c.relay.start();
}

/** Offene Editoren der betroffenen Notizen neu aufbauen lassen (sie hängen danach direkt am geteilten Dokument). */
function refreshEditors(ids: string[]) {
  if (ids.length) emitExternalChange({ notes: ids, tags: false, snippets: false, terms: false, events: false });
}

/** Notiz oder Ordner (Notiz mit Unterseiten) zum Teilen anlegen. Zugriff zuerst „nur Eingeladene“ – nichts ist per Link offen. */
export async function createShare(noteId: string, kind: ShareKind): Promise<string> {
  const c = await requireCtx();
  const source = await ensureSource(c);
  if (!source.hasNote(noteId)) throw new Error('Diese Notiz ist noch nicht bereit. Versuche es gleich noch einmal.');
  const shareId = generateSpaceId();
  const key = generateSecret();
  const title = source.getMeta(noteId)?.title ?? '';
  await api('POST', '/api/shares', { id: shareId, kind, access: 'invited', titleEnc: await encryptShareTitle(key, title) });
  const entry: ShareEntry = { noteId, key, role: 'read', createdAt: Date.now(), kind, access: 'invited', keyVersion: 1 };
  c.registry.set(shareId, entry);
  ensureRelay(c);
  void c.relay?.reconcile();
  refreshEditors(kind === 'folder' ? subtreeIds(source, noteId) : [noteId]);
  return shareId;
}

/** Freigabe beenden: Der Server sperrt sie sofort und leert den Raum; alle Links und Einladungen enden. */
export async function stopShare(shareId: string): Promise<void> {
  const c = await requireCtx();
  try {
    await api('DELETE', `/api/shares/${encodeURIComponent(shareId)}`);
  } catch (e) {
    // Gibt es sie auf dem Server nicht (mehr), soll der Eintrag trotzdem weg.
    if (!(e instanceof ApiError) || e.status !== 404) throw e;
  }
  c.registry.remove(shareId);
  void c.relay?.reconcile();
}

const entryOf = (shareId: string): ShareEntry => {
  const e = ctx?.registry.list().find((i) => i.shareId === shareId)?.entry;
  if (!e) throw new Error('Diese Freigabe gibt es auf diesem Gerät nicht.');
  return e;
};

/** Link-Adresse zum Weitergeben: bei „nur Eingeladene“ ohne Schlüssel, sonst mit Schlüssel im `#`-Teil. */
export function shareUrl(shareId: string, entry: ShareEntry): string {
  const origin = linkOrigin(isTauri);
  return entryAccess(entry) === 'invited' ? buildInvitedUrl(shareId, origin) : buildShareUrl({ shareId, key: entry.key, writeSecret: entry.writeSecret, keyVersion: entryVersion(entry) }, origin);
}

/** Schlüssel erneuern: neue Version für alle aktiven Personen, neuer Schreib-Nachweis; alte Links sind danach tot. */
export function rotateShareKey(shareId: string): Promise<void> {
  // Eine Rotation zur Zeit je Freigabe (`removeMember`, `setAccess` und `ownerDuties` lösen sie sonst gleichzeitig aus und
  // erzeugten zwei Schlüssel für dieselbe Version). Die wartende liest danach den schon erneuerten Eintrag.
  const run = (rotationQueue.get(shareId) ?? Promise.resolve()).catch(() => undefined).then(() => doRotateShareKey(shareId));
  const tail = run.catch(() => undefined);
  rotationQueue.set(shareId, tail);
  void tail.then(() => rotationQueue.get(shareId) === tail && rotationQueue.delete(shareId));
  return run;
}
const rotationQueue = new Map<string, Promise<void>>();

async function doRotateShareKey(shareId: string): Promise<void> {
  const c = await requireCtx();
  const entry = entryOf(shareId);
  const members = await loadMembers(shareId);
  const next = entryVersion(entry) + 1;
  const key = generateSecret();
  const keys: { email: string; sealedKey: string }[] = [];
  for (const m of members.members.filter((x) => x.status === 'active')) {
    if (!m.publicKey) throw new Error(`Für ${m.email} gibt es kein Konto mehr. Entferne die Person und versuche es erneut.`);
    keys.push({ email: m.email, sealedKey: await sealForPerson(m.email, m.publicKey, key, shareId, next) });
  }
  const writeSecret = entryAccess(entry) === 'link_edit' ? generateSecret() : undefined;
  const title = c.source?.getMeta(entry.noteId)?.title ?? '';
  await api('POST', `/api/shares/${encodeURIComponent(shareId)}/rotate`, {
    version: next,
    keys,
    ...(writeSecret ? { writeHash: await hashWriteSecret(writeSecret) } : {}),
    titleEnc: await encryptShareTitle(key, title),
  });
  const { writeSecret: _old, ...rest } = entry;
  c.registry.set(shareId, { ...rest, key, keyVersion: next, ...(writeSecret ? { writeSecret } : {}) });
  void c.relay?.reconcile();
}

/** Wer darf über den Link zugreifen? Beim Wechsel zu „nur Eingeladene“ wird der Schlüssel erneuert (der alte Link hört auf zu funktionieren). */
export async function setAccess(shareId: string, access: ShareAccess): Promise<void> {
  const c = await requireCtx();
  const entry = entryOf(shareId);
  if (entryAccess(entry) === access) return;
  const writeSecret = access === 'link_edit' ? generateSecret() : undefined;
  await api('PUT', `/api/shares/${encodeURIComponent(shareId)}/access`, { access, ...(writeSecret ? { writeHash: await hashWriteSecret(writeSecret) } : {}) });
  const { writeSecret: _old, ...rest } = entry;
  c.registry.set(shareId, { ...rest, access, role: access === 'link_edit' ? 'edit' : 'read', ...(writeSecret ? { writeSecret } : {}) });
  if (access === 'invited') await rotateShareKey(shareId);
  else void c.relay?.reconcile();
}

async function pushTitle(shareId: string, entry: ShareEntry, title: string) {
  try {
    await api('PUT', `/api/shares/${encodeURIComponent(shareId)}/title`, { titleEnc: await encryptShareTitle(entry.key, title) });
  } catch {
    /* beim nächsten Titelwechsel wieder */
  }
}

// ---- Personen ---------------------------------------------------------------------------------------------------------------

export { KeyChangedError };

/**
 * Schlüssel für eine Person versiegeln: erst den öffentlichen Schlüssel der Adresse mit dem beim ersten Mal gemerkten vergleichen (Trust on first use;
 * bei Abweichung `KeyChangedError`, es wird nichts versiegelt), dann mit Herkunfts-MAC des eigenen Konto-Schlüssels.
 */
async function sealForPerson(email: string, publicKey: string, key: string, shareId: string, version: number): Promise<string> {
  pinKey('invitee', email, publicKey);
  return sealShareKey(fromBase64Url(publicKey), key, shareId, version, (await accountKeyPair()).privateKey);
}

/** Der Besitzer hat nach Rückfrage bei der Person den neuen Schlüssel bestätigt; danach geht Einladen, Erneuern und Versiegeln wieder. */
export const trustInviteeKey = (email: string, publicKey: string) => trustKey('invitee', email, publicKey);

export interface MemberView {
  email: string;
  name: string | null;
  role: MemberRole;
  status: 'pending' | 'active';
  publicKey: string | null;
}
export interface MembersResponse {
  members: MemberView[];
  keyVersion: number;
  needsRotation: boolean;
  access: ShareAccess;
  kind: ShareKind;
}

export const loadMembers = (shareId: string) => api<MembersResponse>('GET', `/api/shares/${encodeURIComponent(shareId)}/members`);

/**
 * Person per E-Mail einladen. Hat sie ein Konto, wird der Schlüssel gleich für ihren öffentlichen Schlüssel versiegelt; sonst bleibt die
 * Einladung ausstehend (der Server schickt eine Mail ohne Inhalt) und ein Gerät des Besitzers versiegelt später (`ownerDuties`).
 */
export async function inviteByEmail(shareId: string, email: string, role: MemberRole): Promise<{ status: 'pending' | 'active'; accountExists: boolean }> {
  const entry = entryOf(shareId);
  const look = await api<{ exists: boolean; publicKey?: string }>('POST', '/api/shares/lookup', { email });
  const version = entryVersion(entry);
  const sealedKey = look.exists && look.publicKey ? await sealForPerson(email, look.publicKey, entry.key, shareId, version) : undefined;
  const r = await api<{ status: 'pending' | 'active' }>('POST', `/api/shares/${encodeURIComponent(shareId)}/members`, { email, role, ...(sealedKey ? { sealedKey, keyVersion: version } : {}) });
  return { status: r.status, accountExists: look.exists };
}

export const setMemberRole = (shareId: string, email: string, role: MemberRole) =>
  api('PUT', `/api/shares/${encodeURIComponent(shareId)}/members/${encodeURIComponent(email)}/role`, { role });

/** Person entfernen: Ihr Zugriff endet sofort, danach wird der Schlüssel erneuert (alte Links hören auf zu funktionieren). */
export async function removeMember(shareId: string, email: string): Promise<void> {
  await api('DELETE', `/api/shares/${encodeURIComponent(shareId)}/members/${encodeURIComponent(email)}`);
  await rotateShareKey(shareId);
}

/** Besitzer-Gerät: ausstehende Einladungen versiegeln (Konto ist da) und eine nachzuholende Rotation erledigen. Gibt zurück, was getan wurde. */
export async function ownerDuties(shareIds?: string[]): Promise<{ sealed: number; rotated: number }> {
  const out = { sealed: 0, rotated: 0 };
  if (!ctx || getKeyState() !== 'ready') return out;
  for (const { shareId } of ctx.registry.list()) {
    if (shareIds && !shareIds.includes(shareId)) continue;
    try {
      let list = await loadMembers(shareId);
      if (list.needsRotation) {
        await rotateShareKey(shareId);
        out.rotated++;
        list = await loadMembers(shareId);
      }
      const entry = entryOf(shareId);
      for (const m of list.members) {
        if (m.status !== 'pending' || !m.publicKey) continue;
        const sealedKey = await sealForPerson(m.email, m.publicKey, entry.key, shareId, entryVersion(entry));
        await api('PUT', `/api/shares/${encodeURIComponent(shareId)}/members/${encodeURIComponent(m.email)}/key`, { sealedKey, keyVersion: entryVersion(entry) });
        out.sealed++;
      }
    } catch (e) {
      // Beendet auf einem anderen Gerät: Eintrag aufräumen. Alles andere (Netz …) beim nächsten Mal.
      if (e instanceof ApiError && e.status === 410) ctx?.registry.remove(shareId);
    }
  }
  return out;
}

// Ausstehende Einladungen und Rotationen alle paar Minuten nachsehen, solange die App sichtbar ist.
const DUTY_MS = 2 * 60 * 1000;
if (typeof window !== 'undefined') {
  window.setInterval(() => {
    if (document.visibilityState === 'visible' && ctx?.registry.list().length) void ownerDuties();
  }, DUTY_MS);
}

// ---- „Mit mir geteilt“ -----------------------------------------------------------------------------------------------------

export interface SharedItem {
  shareId: string;
  kind: ShareKind;
  role: MemberRole;
  /** `pending`: Einladung da, der Schlüssel wird noch freigegeben. */
  status: 'pending' | 'active';
  /** Freigabe-Schlüssel (nur bei `active`). */
  key: string | null;
  keyVersion: number;
  title: string | null;
  ownerName: string;
  ownerEmail: string;
  invitedAt: number;
  /** `false`: der Schlüssel kam ohne Herkunfts-Nachweis (ältere Einladung) – er lässt sich nicht dem Besitzer zuordnen. */
  keyAuthenticated: boolean;
  /** Der öffentliche Schlüssel des Besitzers hat sich geändert: der Schlüssel wird nicht geöffnet. */
  ownerKeyChanged: boolean;
}

interface SharedRow {
  shareId: string;
  kind: ShareKind;
  role: MemberRole;
  status: 'pending' | 'active';
  sealedKey: string | null;
  keyVersion: number;
  titleEnc: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerPublicKey?: string | null;
  invitedAt: number;
}

export async function openSharedRow(r: SharedRow): Promise<SharedItem> {
  let key: string | null = null;
  let keyAuthenticated = false;
  let ownerKeyChanged = false;
  if (r.status === 'active' && r.sealedKey) {
    try {
      // Der Schlüssel des Besitzers wird beim ersten Sehen gemerkt; ändert er sich, öffnen wir nichts (jemand könnte einen Schlüssel unterschieben).
      if (r.ownerPublicKey) pinKey('owner', r.ownerEmail, r.ownerPublicKey);
      const own = await accountKeyPair();
      if (r.ownerPublicKey) {
        const opened = await openShareKeyFrom(own.privateKey, r.sealedKey, r.shareId, r.keyVersion, fromBase64Url(r.ownerPublicKey));
        key = opened.key;
        keyAuthenticated = opened.authenticated;
      } else {
        key = await openShareKey(own.privateKey, r.sealedKey, r.shareId, r.keyVersion);
      }
    } catch (e) {
      key = null;
      ownerKeyChanged = e instanceof KeyChangedError;
    }
  }
  const title = key && r.titleEnc ? await decryptShareTitle(key, r.titleEnc) : null;
  return { shareId: r.shareId, kind: r.kind, role: r.role, status: r.status, key, keyVersion: r.keyVersion, title, ownerName: r.ownerName, ownerEmail: r.ownerEmail, invitedAt: r.invitedAt, keyAuthenticated, ownerKeyChanged };
}

export async function fetchSharedWithMe(): Promise<SharedItem[]> {
  const { shares } = await api<{ shares: SharedRow[] }>('GET', '/api/shares/shared-with-me');
  return Promise.all(shares.map(openSharedRow));
}

export async function fetchSharedOne(shareId: string): Promise<SharedItem> {
  return openSharedRow(await api<SharedRow>('GET', `/api/shares/${encodeURIComponent(shareId)}/mine`));
}

const SEEN_KEY = 'mitschrift:shared-seen';
const readSeen = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
let seen = new Set(readSeen());
const seenListeners = new Set<() => void>();
export function markSeen(shareId: string) {
  if (seen.has(shareId)) return;
  seen = new Set([...seen, shareId]);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-500)));
  } catch {
    /* gilt dann nur bis zum Neuladen */
  }
  seenListeners.forEach((l) => l());
}

export interface SharedState {
  items: SharedItem[];
  /** Noch nie geöffnete Einladungen. */
  unseen: number;
  loading: boolean;
  refresh(): void;
}

/** Liste „Mit mir geteilt“ (nur mit Anmeldung und entsperrten Schlüsseln); aktualisiert sich beim Öffnen, bei Fokus und alle paar Minuten. */
export function useSharedWithMe(enabled: boolean): SharedState {
  const [items, setItems] = useState<SharedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    seenListeners.add(l);
    return () => void seenListeners.delete(l);
  }, []);
  useEffect(() => {
    if (!enabled) return setItems([]);
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        if (!(await currentUser())) return;
        const list = await fetchSharedWithMe();
        if (!cancelled) setItems(list);
      } catch {
        /* offline: alte Liste bleibt */
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const t = window.setInterval(() => void load(), DUTY_MS);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, tick]);
  return { items, unseen: items.filter((i) => !seen.has(i.shareId)).length, loading, refresh: () => setTick((n) => n + 1) };
}
