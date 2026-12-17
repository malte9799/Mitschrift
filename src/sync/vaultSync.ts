import { type SyncHooks } from '@/storage';
import type { StorageAdapter } from '@/storage/types';
import { createApplier, createHooks } from './bridge';
import type { KeyRing } from './crypto';
import type { SyncDb } from './db';
import { SyncEngine } from './engine';
import { reconcileAll, watchExternalChanges } from './reconcile';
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
  const applier = createApplier(() => engine, o.adapter);
  engine = new SyncEngine({
    keys: o.keys,
    db: o.db,
    transport: o.transport,
    applier,
    schema: o.schema,
    // Erst nach dem ersten Abgleich: nur Notizen, die der Bereich noch nicht kennt, werden hochgeladen.
    listNotes: () => o.adapter().listNotes(),
    reconcile: () => reconcileAll({ engine, adapter: o.adapter, applier }),
    onNotice: o.onNotice,
    backoff: o.backoff,
  });
  const hooks = createHooks(() => engine);
  let unwatch: (() => void) | null = null;
  return {
    engine,
    hooks,
    async start() {
      unwatch = watchExternalChanges({ engine, adapter: o.adapter, applier });
      await engine.start();
    },
    stop() {
      unwatch?.();
      unwatch = null;
      engine.stop();
    },
  };
}
