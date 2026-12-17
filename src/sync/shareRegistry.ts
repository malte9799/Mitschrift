/**
 * Welche Notizen/Ordner eines Vaults geteilt werden – mit Schlüssel. Die Liste liegt beim Besitzer, je Vault:
 *  - Vault mit Sync: im verschlüsselten Index des Bereichs (`shares`): alle Geräte des Kontos mit diesem Vault vermitteln,
 *  - Vault ohne Sync: nur auf diesem Gerät (App-Speicher: `localStorage`, Ordner: `.mitschrift/shares.json` im Ordner).
 * Der Server kennt weder Schlüssel noch Zuordnung zu Notizen.
 */
import * as Y from 'yjs';
import { validShareEntry, type ShareEntry } from './share';

export interface ShareItem {
  shareId: string;
  entry: ShareEntry;
}

export interface ShareRegistry {
  list(): ShareItem[];
  /** Neu oder ersetzen. */
  set(shareId: string, entry: ShareEntry): void;
  remove(shareId: string): void;
  /** Ruft `cb` bei jeder Änderung (auch durch andere Geräte). Gibt die Abmeldung zurück. */
  observe(cb: () => void): () => void;
}

/** Registry im Index-Dokument eines synchronisierten Vaults (Eintrag-Form wie bei den Link-Freigaben, Altbestand bleibt gültig). */
export function indexRegistry(index: Y.Doc): ShareRegistry {
  const map = () => index.getMap<ShareEntry>('shares');
  return {
    list() {
      const out: ShareItem[] = [];
      map().forEach((entry, shareId) => {
        if (validShareEntry(entry)) out.push({ shareId, entry });
      });
      return out;
    },
    set: (id, entry) => index.transact(() => map().set(id, entry), 'local'),
    remove: (id) => index.transact(() => map().delete(id), 'local'),
    observe(cb) {
      const m = map();
      m.observe(cb);
      return () => m.unobserve(cb);
    },
  };
}

/** Wo eine lokale Registry ihren Text ablegt (`null` = nichts gespeichert). */
export interface RegistryStorage {
  read(): Promise<string | null>;
  write(text: string | null): Promise<void>;
}

const parse = (text: string | null): Map<string, ShareEntry> => {
  const out = new Map<string, ShareEntry>();
  if (!text) return out;
  try {
    const v = JSON.parse(text) as { shares?: Record<string, unknown> };
    for (const [id, e] of Object.entries(v.shares ?? {})) if (validShareEntry(e)) out.set(id, e);
  } catch {
    /* kaputte Datei: leer beginnen */
  }
  return out;
};

/** Lokale Registry (Vault ohne Sync). `load()` vor der ersten Benutzung; Schreiben läuft im Hintergrund, nacheinander. */
export async function localRegistry(storage: RegistryStorage): Promise<ShareRegistry> {
  const items = parse(await storage.read().catch(() => null));
  const listeners = new Set<() => void>();
  let chain: Promise<unknown> = Promise.resolve();
  const save = () => {
    const text = items.size ? JSON.stringify({ shares: Object.fromEntries(items) }, null, 2) : null;
    chain = chain.then(() => storage.write(text)).catch((e) => console.warn('Mitschrift: Freigaben nicht gespeichert', e));
  };
  const notify = () => listeners.forEach((l) => l());
  return {
    list: () => [...items].map(([shareId, entry]) => ({ shareId, entry })),
    set(id, entry) {
      items.set(id, entry);
      save();
      notify();
    },
    remove(id) {
      if (items.delete(id)) {
        save();
        notify();
      }
    },
    observe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/** `localStorage`-Ablage für einen App-Speicher-Vault. */
export function appVaultRegistryStorage(vaultId: string, s: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): RegistryStorage {
  const key = `mitschrift:shares:${vaultId}`;
  return {
    read: async () => s?.getItem(key) ?? null,
    write: async (text) => (text === null ? s?.removeItem(key) : s?.setItem(key, text)),
  };
}

/** Beim Einschalten des Syncs: Einträge der lokalen Registry in die des Bereichs übernehmen (und lokal entfernen). */
export function moveEntries(from: ShareRegistry, to: ShareRegistry) {
  const have = new Set(to.list().map((i) => i.shareId));
  for (const { shareId, entry } of from.list()) {
    if (!have.has(shareId)) to.set(shareId, entry);
    from.remove(shareId);
  }
}

/** Beim Ausschalten: Einträge des Bereichs auf dieses Gerät kopieren (die Cloud-Kopie behält sie). */
export function copyEntries(from: ShareRegistry, to: ShareRegistry) {
  const have = new Set(to.list().map((i) => i.shareId));
  for (const { shareId, entry } of from.list()) if (!have.has(shareId)) to.set(shareId, entry);
}
