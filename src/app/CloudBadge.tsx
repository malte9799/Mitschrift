import { Icon } from '@/ui/Icon';
import { syncBadge } from '@/sync/badge';
import { useSyncGate, useSyncStatus } from '@/sync';

/** Cloud-Symbol eines synchronisierten Vaults. Ohne `live` (Vault ist gerade nicht offen) nur das Symbol, mit `live` zusätzlich der Zustand. */
export function CloudBadge({ live = false, className = '' }: { live?: boolean; className?: string }) {
  return live ? <LiveBadge className={className} /> : <span className={`cloud-badge ${className}`} title="Mit der Cloud synchronisiert" role="img" aria-label="Mit der Cloud synchronisiert"><Icon name="cloud" /></span>;
}

function LiveBadge({ className }: { className: string }) {
  const status = useSyncStatus();
  const gate = useSyncGate();
  const b = syncBadge(status, gate);
  return (
    <span className={`cloud-badge ${className}`} data-state={b.kind} title={b.label} role="img" aria-label={`Cloud: ${b.label}`}>
      <Icon name={b.kind === 'locked' || b.kind === 'paused' ? 'cloud-off' : 'cloud'} />
    </span>
  );
}

/** Zustand des offenen Vaults (für Menüs: z. B. „Anmelden …“ anbieten). */
export function useCloudBadge() {
  return syncBadge(useSyncStatus(), useSyncGate());
}

/** Zustand als Text (neben dem Symbol, z. B. in der Vault-Verwaltung). */
export function CloudStatusText() {
  const b = syncBadge(useSyncStatus(), useSyncGate());
  return <span className="cloud-status" data-state={b.kind}>{b.label}</span>;
}
