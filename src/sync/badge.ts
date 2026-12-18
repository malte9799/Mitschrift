import type { SyncStatus } from './engine';
import type { SyncGate } from './index';

/** Wie der Sync eines Vaults neben dem Cloud-Symbol angezeigt wird. */
export type SyncBadgeKind = 'synced' | 'syncing' | 'offline' | 'locked' | 'paused' | 'error';

export interface SyncBadge {
  kind: SyncBadgeKind;
  label: string;
  /** Was der Nutzer tun kann, damit es weitergeht. */
  fix?: 'login' | 'unlock';
}

const SIGNED_OUT: SyncBadge = { kind: 'locked', label: 'Sync pausiert – nicht angemeldet', fix: 'login' };

/** Aus Engine-Status und Zugangs-Zustand: synchronisiert · synchronisiert gerade · offline · gesperrt (nicht angemeldet/entsperrt) · pausiert · Fehler. */
export function syncBadge(status: Pick<SyncStatus, 'conn' | 'pending' | 'seeding' | 'denied' | 'paused' | 'skipped'>, gate: SyncGate): SyncBadge {
  if (gate === 'signed-out') return SIGNED_OUT;
  if (gate === 'locked') return { kind: 'locked', label: 'Sync pausiert – Konto entsperren', fix: 'unlock' };
  if (gate === 'waiting') return { kind: 'locked', label: 'Sync pausiert – wartet auf Freigabe' };
  if (gate === 'removed') return { kind: 'error', label: 'Kein Zugriff auf die Cloud-Kopie' };
  if (gate === 'error') return { kind: 'error', label: 'Schlüssel nicht ladbar' };
  if (status.conn === 'denied') return status.denied === 401 ? SIGNED_OUT : { kind: 'error', label: 'Kein Zugriff auf die Cloud-Kopie' };
  if (status.conn === 'off') return { kind: 'offline', label: 'Wird gestartet …' };
  if (status.conn === 'offline') return { kind: 'offline', label: status.pending ? `Offline · ${status.pending} Änderungen warten` : 'Offline' };
  if (status.conn === 'connecting') return { kind: 'syncing', label: 'Verbinde …' };
  if (status.paused) return { kind: 'paused', label: 'Pausiert – Abo abgelaufen' };
  if (status.seeding) return { kind: 'syncing', label: `Lade hoch … ${status.seeding.done} / ${status.seeding.total}` };
  if (status.pending) return { kind: 'syncing', label: `Synchronisiere … (${status.pending})` };
  if (status.skipped) return { kind: 'error', label: 'Einige Änderungen konnten nicht entschlüsselt werden' };
  return { kind: 'synced', label: 'Synchronisiert' };
}
