import { DEFAULT_APP_VAULT } from '@/storage/appVaults';
import { listVaults, setVaultSpace } from '@/storage/vault/vaultList';

/**
 * Welcher Vault mit welchem Sync-Bereich verbunden ist – je Gerät:
 *  - Ordner-Vault: `.mitschrift/sync.json` im Ordner (überlebt Umbenennen und Verschieben; siehe `FolderAdapter.readSyncLink`),
 *  - App-Speicher-Vault: `localStorage` `mitschrift:sync-spaces`, nach Vault-ID (`default` = der Standard-„App-Speicher“).
 * Vor dem Sync je Vault gab es genau eine Einstellung `mitschrift:sync` (ein Bereich je Gerät); sie gehört zum Standard-„App-Speicher“
 * und wird beim Start dorthin übernommen (`migrateLegacyConfig`).
 */

/** Lokale Einstellung: nur die Bereichs-ID. `secret` ist Altbestand aus Phase 1 und wird beim ersten Start auf den Server migriert. */
export interface SyncConfig {
  spaceId: string;
  secret?: string;
}

export interface FolderLink {
  readSyncLink(): Promise<{ spaceId: string } | null>;
  writeSyncLink(link: { spaceId: string } | null): Promise<void>;
  readKeptSpace(): Promise<string | null>;
  writeKeptSpace(spaceId: string | null): Promise<void>;
}

/** Die Verknüpfung ließ sich nicht lesen (Datei unlesbar, kaputt) – nicht dasselbe wie „kein Sync“: dann darf nichts Neues angelegt werden. */
export class LinkReadError extends Error {
  constructor(cause?: unknown) {
    super('Die Sync-Einstellung dieses Vaults ließ sich nicht lesen. Es wurde nichts geändert; versuche es später noch einmal.', { cause });
    this.name = 'LinkReadError';
  }
}

export type LinkTarget = { kind: 'app'; id: string } | { kind: 'folder'; adapter: FolderLink; path?: string };

export const LEGACY_KEY = 'mitschrift:sync';
export const MAP_KEY = 'mitschrift:sync-spaces';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const defaultStore = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

const valid = (c: unknown): c is SyncConfig => !!c && typeof c === 'object' && typeof (c as SyncConfig).spaceId === 'string' && !!(c as SyncConfig).spaceId;
const clean = (c: SyncConfig): SyncConfig => ({ spaceId: c.spaceId, ...(c.secret ? { secret: c.secret } : {}) });

/** `strict`: kaputte oder unlesbare Zuordnung wirft `LinkReadError` statt „leer“ zu liefern (wo daraus etwas geschrieben oder angelegt wird). */
function readMap(s: Store | null, strict = false): Record<string, SyncConfig> {
  try {
    const m = JSON.parse(s?.getItem(MAP_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, SyncConfig> = {};
    for (const [k, v] of Object.entries(m ?? {})) if (valid(v)) out[k] = clean(v);
    return out;
  } catch (err) {
    if (strict) throw new LinkReadError(err);
    return {};
  }
}

export const KEPT_KEY = 'mitschrift:sync-kept';
function readKeptMap(s: Store | null, strict = false): Record<string, string> {
  try {
    const m = JSON.parse(s?.getItem(KEPT_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(m ?? {})) if (typeof v === 'string' && v) out[k] = v;
    return out;
  } catch (err) {
    if (strict) throw new LinkReadError(err);
    return {};
  }
}

/**
 * Altbestand übernehmen: die einzige frühere Einstellung gehört zum Standard-„App-Speicher“. Verlustfrei: Erst wird die neue Zuordnung
 * geschrieben und zurückgelesen, dann erst der alte Eintrag entfernt (bleibt erhalten, wenn etwas nicht passt).
 */
export function migrateLegacyConfig(s: Store | null = defaultStore()): 'none' | 'migrated' | 'kept' {
  if (!s) return 'none';
  let old: unknown;
  try {
    const raw = s.getItem(LEGACY_KEY);
    if (raw === null) return 'none';
    old = JSON.parse(raw);
  } catch {
    return 'kept';
  }
  if (!valid(old)) return 'kept';
  const map = readMap(s);
  const existing = map[DEFAULT_APP_VAULT];
  if (existing && existing.spaceId !== old.spaceId) return 'kept'; // nichts überschreiben
  // Das Geheimnis aus Phase 1 mitnehmen, solange es noch nicht auf den Server migriert wurde.
  map[DEFAULT_APP_VAULT] = existing ? { ...existing, ...(old.secret && !existing.secret ? { secret: old.secret } : {}) } : clean(old);
  s.setItem(MAP_KEY, JSON.stringify(map));
  if (readMap(s)[DEFAULT_APP_VAULT]?.spaceId !== old.spaceId) return 'kept';
  s.removeItem(LEGACY_KEY);
  return 'migrated';
}

export async function readLink(t: LinkTarget, s: Store | null = defaultStore()): Promise<SyncConfig | null> {
  if (t.kind === 'folder') {
    try {
      return await t.adapter.readSyncLink();
    } catch (err) {
      throw new LinkReadError(err);
    }
  }
  migrateLegacyConfig(s);
  return readMap(s, true)[t.id] ?? null;
}

/** Bereich, der beim Ausschalten mit „Cloud-Kopie behalten“ zurückblieb (`null`: keiner). */
export async function readKept(t: LinkTarget, s: Store | null = defaultStore()): Promise<string | null> {
  if (t.kind === 'folder') {
    try {
      return await t.adapter.readKeptSpace();
    } catch (err) {
      throw new LinkReadError(err);
    }
  }
  return readKeptMap(s, true)[t.id] ?? null;
}

export async function writeKept(t: LinkTarget, spaceId: string | null, s: Store | null = defaultStore()): Promise<void> {
  if (t.kind === 'folder') return t.adapter.writeKeptSpace(spaceId);
  const map = readKeptMap(s);
  if (spaceId) map[t.id] = spaceId;
  else delete map[t.id];
  s?.setItem(KEPT_KEY, JSON.stringify(map));
}

export async function writeLink(t: LinkTarget, c: SyncConfig | null, s: Store | null = defaultStore()): Promise<void> {
  if (t.kind === 'folder') {
    await t.adapter.writeSyncLink(c ? { spaceId: c.spaceId } : null);
    if (t.path) setVaultSpace(t.path, c?.spaceId ?? null);
    return;
  }
  migrateLegacyConfig(s);
  const map = readMap(s, true); // eine kaputte Zuordnung nicht überschreiben
  if (c) map[t.id] = clean(c);
  else delete map[t.id];
  s?.setItem(MAP_KEY, JSON.stringify(map));
}

/** Bereiche, mit denen Vaults auf diesem Gerät verbunden sind (App-Speicher und bekannte Ordner) – die brauchen keinen Eintrag unter „In der Cloud“. */
export function linkedSpaceIds(s: Store | null = defaultStore()): Set<string> {
  migrateLegacyConfig(s);
  const ids = new Set(Object.values(readMap(s)).map((c) => c.spaceId));
  for (const v of listVaults()) if (v.spaceId) ids.add(v.spaceId);
  return ids;
}

/** Bereichs-ID des App-Speicher-Vaults (ohne ihn zu öffnen), z. B. für das Cloud-Symbol in der Vault-Liste. */
export function appVaultSpace(id: string, s: Store | null = defaultStore()): string | null {
  migrateLegacyConfig(s);
  return readMap(s)[id]?.spaceId ?? null;
}
