import { emitExternalChange } from '@/storage/changes';
import type { FolderDef, StorageAdapter } from '@/storage/types';
import type { SyncDb } from './db';
import type { SyncEngine } from './engine';

/**
 * Gleicht die Liste der angelegten Ordner ab (Name/Pfad, Symbol, Farbe, Beschreibung – auch leere Ordner). Sie liegt im Index-Dokument
 * als Map `folders`: Pfad → Aussehen, `null` = gelöscht. Ältere App-Versionen kennen die Map nicht und lassen sie in Ruhe.
 *
 * Ordner haben keine Bearbeitungszeit. Wer geändert hat, zeigt der Vergleich mit dem zuletzt abgeglichenen Stand (`base`, liegt in der
 * Sync-Datenbank): Hier geändert → hochladen, dort geändert → übernehmen. Haben beide denselben Ordner geändert, gilt der Bereich;
 * eine Änderung wiegt mehr als ein Löschen.
 */
export const FOLDERS = 'folders';
const BASE = 'folders';

type Look = Omit<FolderDef, 'path'>;
type Looks = Record<string, Look>;

const lookOf = ({ icon, color, description }: Look): Look => ({
  ...(typeof icon === 'string' && icon ? { icon } : {}),
  ...(typeof color === 'string' && color ? { color } : {}),
  ...(typeof description === 'string' && description ? { description } : {}),
});
const same = (a?: Look, b?: Look) => (a && b ? JSON.stringify(a) === JSON.stringify(b) : !a && !b);

/** Neuer Stand eines Ordners aus hier (`local`), dort (`remote`) und dem zuletzt gemeinsamen Stand (`base`); `undefined` = gibt es nicht. */
export function mergeFolder(local?: Look, remote?: Look, base?: Look): Look | undefined {
  if (same(local, remote) || same(remote, base)) return local;
  if (same(local, base)) return remote;
  if (!local || !remote) return local ?? remote;
  // Beide Geräte kannten den Ordner schon vor dem ersten Abgleich: was nur eines festgelegt hat, bleibt erhalten.
  return base ? remote : lookOf({ ...local, ...remote });
}

export interface FolderSync {
  /** `local`: Änderung in der App. `first`: Der Bereich ist geladen, der erste Abgleich darf laufen. */
  run(why: 'local' | 'remote' | 'outside' | 'first'): Promise<void>;
  watch(): () => void;
}

export function createFolderSync(o: { engine: () => SyncEngine; adapter: () => StorageAdapter; db: Pick<SyncDb, 'getMeta' | 'putMeta'> }): FolderSync {
  let chain: Promise<void> = Promise.resolve();
  let stopped = false;

  async function merge(why: Parameters<FolderSync['run']>[0]) {
    const e = o.engine();
    await e.ready;
    const stored = await o.db.getMeta<Looks>(BASE);
    // Noch nie abgeglichen: erst wissen, was im Bereich steht (`first`), sonst überschriebe dieses Gerät das Aussehen der anderen.
    if (stopped || (!stored && why !== 'first')) return;
    const base = new Map(Object.entries(stored ?? {}));
    const list = await o.adapter().listFolders();
    if (stopped) return;
    const local = new Map(list.map((f) => [f.path, lookOf(f)]));
    const map = e.index.getMap<Look | null>(FOLDERS);
    const remote = new Map<string, Look>();
    for (const [path, v] of map) if (path && v && typeof v === 'object') remote.set(path, lookOf(v));
    // Alles auf einmal weg, ohne dass es in der App gelöscht wurde: Die Datei fehlt oder ist kaputt – nicht überall löschen.
    const lost = why !== 'local' && !local.size && base.size > 0;

    const next = new Map<string, Look>();
    for (const path of new Set([...local.keys(), ...remote.keys()])) {
      const look = lost ? remote.get(path) : mergeFolder(local.get(path), remote.get(path), base.get(path));
      if (look) next.set(path, look);
    }
    e.index.transact(() => {
      for (const [path, look] of next) if (!same(look, remote.get(path))) map.set(path, look);
      for (const path of remote.keys()) if (!next.has(path)) map.set(path, null);
    }, 'local');
    if (next.size !== local.size || [...next].some(([path, look]) => !same(look, local.get(path)))) {
      await o.adapter().saveFolders([...next].map(([path, look]) => ({ path, ...look })));
      emitExternalChange({ notes: [], tags: false, snippets: false, terms: false, events: false, folders: true, source: 'sync' });
    }
    await o.db.putMeta(BASE, Object.fromEntries(next));
  }

  const run: FolderSync['run'] = (why) => {
    chain = chain.then(() => merge(why)).catch((err) => console.error('Mitschrift Sync: Ordner', err));
    return chain;
  };

  return {
    run,
    watch() {
      stopped = false;
      const map = o.engine().index.getMap(FOLDERS);
      const onMap = (_e: unknown, txn: { local: boolean }) => void (txn.local || run('remote'));
      map.observe(onMap);
      return () => {
        stopped = true;
        map.unobserve(onMap);
      };
    },
  };
}
