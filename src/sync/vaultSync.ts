import { type SyncHooks } from '@/storage';
import { onExternalChange } from '@/storage/changes';
import type { StorageAdapter } from '@/storage/types';
import { createApplier, createHooks } from './bridge';
import type { KeyRing } from './crypto';
import type { SyncDb } from './db';
import { SyncEngine } from './engine';
import { createFolderSync } from './folders';
import { reconcileAll, watchExternalChanges, type ReconcileDeps } from './reconcile';
import { createTagSync } from './tags';
import type { Transport } from './transport';

/**
 * Der Sync eines geöffneten Vaults: Engine, Anbindung an den Speicher (`adapter` – App-Speicher oder Ordner), Hooks für lokale
 * Änderungen und Beobachtung von Änderungen von außen. Unabhängig von Netz, Konto und Oberfläche (`index.ts` setzt es zusammen) –
 * so lässt es sich mit einem Fake-Server und Speichern im Arbeitsspeicher testen.
 */
export interface VaultSyncOptions {
  keys: KeyRing;
  db: SyncDb;
  transport: Transport;
  adapter: () => StorageAdapter;
  schema: ConstructorParameters<typeof SyncEngine>[0]['schema'];
  onNotice?: (kind: string) => void;
  backoff?: number[];
  /** Ordner-Vault: Notizen, die bei geschlossener App verschwanden, als gelöscht erkennen (mit Rückfrage bei vielen auf einmal). */
  trackVanished?: boolean;
  /** Rückfrage bei auffällig vielen verschwundenen Notizen (nur mit `trackVanished` und bei Beobachtung). */
  confirmVanished?: ReconcileDeps['confirmVanished'];
  /** Wartezeit vor „wirklich gelöscht“ (Standard 1 s; Tests kürzer). */
  recheckMs?: number;
}

export interface VaultSync {
  engine: SyncEngine;
  /** Für `setSyncHooks`: lokale Änderungen aus der App. */
  hooks: SyncHooks;
  start(): Promise<void>;
  stop(): void;
}

export function createVaultSync(o: VaultSyncOptions): VaultSync {
  // eslint-disable-next-line prefer-const -- Applier und Engine kennen sich gegenseitig
  let engine: SyncEngine;
  const holdBack = new Set<string>();
  const applier = createApplier(() => engine, o.adapter, holdBack);
  const rdeps: ReconcileDeps = {
    get engine() {
      return engine;
    },
    adapter: o.adapter,
    applier,
    recheckMs: o.recheckMs,
    confirmVanished: o.confirmVanished,
    holdBack,
    known: o.trackVanished ? { load: () => o.db.getMeta<{ at: number; ids: string[] }>('knownNotes'), save: (v) => o.db.putMeta('knownNotes', v) } : undefined,
  };
  const folders = createFolderSync({ engine: () => engine, adapter: o.adapter, db: o.db });
  const tags = createTagSync({ engine: () => engine, adapter: o.adapter, applier, db: o.db });
  engine = new SyncEngine({
    keys: o.keys,
    db: o.db,
    transport: o.transport,
    applier,
    schema: o.schema,
    // Erst nach dem ersten Abgleich: nur Notizen, die der Bereich noch nicht kennt, werden hochgeladen.
    listNotes: () => o.adapter().listNotes(),
    reconcile: async () => {
      await folders.run('first');
      await tags.run('first');
      await reconcileAll(rdeps);
    },
    onNotice: o.onNotice,
    backoff: o.backoff,
  });
  const hooks: SyncHooks = { ...createHooks(() => engine), afterFolders: () => void folders.run('local'), afterTags: (merged) => void tags.run('local', merged) };
  let unwatch: (() => void) | null = null;
  return {
    engine,
    hooks,
    async start() {
      // Was zuletzt bekannt war und jetzt im Ordner fehlt, nicht still neu anlegen lassen (siehe `reconcileAll`).
      if (rdeps.known) {
        const prev = await rdeps.known.load();
        if (prev) {
          const have = new Set((await o.adapter().listNotes()).map((n) => n.id));
          for (const id of prev.ids) if (!have.has(id)) holdBack.add(id);
        }
      }
      const off = [
        watchExternalChanges(rdeps),
        folders.watch(),
        tags.watch(),
        onExternalChange((c) => {
          if (c.folders && c.source !== 'sync') void folders.run('outside');
          if (c.tags && c.source !== 'sync') void tags.run('outside');
        }),
      ];
      unwatch = () => off.forEach((f) => f());
      await engine.start();
    },
    stop() {
      unwatch?.();
      unwatch = null;
      engine.stop();
    },
  };
}
