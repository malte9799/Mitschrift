import type { SyncStatus } from './engine';
import type { SyncGate } from './index';

/** Wie der Sync eines Vaults neben dem Cloud-Symbol angezeigt wird. */
export type SyncBadgeKind = 'synced' | 'syncing' | 'offline' | 'locked' | 'paused' | 'error';

export interface SyncBadge {
  kind: SyncBadgeKind;
  label: string;
}

/** Aus Engine-Status und Zugangs-Zustand: synchronisiert · synchronisiert gerade · offline · gesperrt (nicht angemeldet/entsperrt) · pausiert · Fehler. */
export function syncBadge(status: Pick<SyncStatus, 'conn' | 'pending' | 'seeding' | 'denied' | 'paused'>, gate: SyncGate): SyncBadge {
  if (gate === 'signed-out') return { kind: 'locked', label: 'Nicht angemeldet' };
  if (gate === 'locked') return { kind: 'locked', label: 'Gesperrt – Schlüssel nötig' };
  if (gate === 'waiting') return { kind: 'locked', label: 'Wartet auf Freigabe' };
  if (gate === 'removed') return { kind: 'error', label: 'Kein Zugriff auf den Bereich' };
  if (gate === 'error') return { kind: 'error', label: 'Schlüssel nicht ladbar' };
  if (status.conn === 'denied') return status.denied === 401 ? { kind: 'locked', label: 'Nicht angemeldet' } : { kind: 'error', label: 'Kein Zugriff auf den Bereich' };
  if (status.conn === 'off') return { kind: 'offline', label: 'Wird gestartet …' };
  if (status.conn === 'offline') return { kind: 'offline', label: status.pending ? `Offline · ${status.pending} Änderungen warten` : 'Offline' };
  if (status.conn === 'connecting') return { kind: 'syncing', label: 'Verbinde …' };
  if (status.paused) return { kind: 'paused', label: 'Pausiert – Abo abgelaufen' };
  if (status.seeding) return { kind: 'syncing', label: `Lade hoch … ${status.seeding.done} / ${status.seeding.total}` };
  if (status.pending) return { kind: 'syncing', label: `Synchronisiere … (${status.pending})` };
  return { kind: 'synced', label: 'Synchronisiert' };
}
