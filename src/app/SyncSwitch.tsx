import { useSession } from '@/account';
import { LegalLinks } from '@/legal/LegalLinks';
import { betaEnabled } from '@/sync/beta';
import { switchSync } from '@/sync/betaSwitch';
import { getSyncConfig } from '@/sync';
import { confirmDialog } from '@/ui/Dialog';

/** Schalter „Sync (experimentell)“: blendet Konto und alle Sync-Oberflächen ein und aus (siehe `switchSync`). */
export function SyncSwitch({ onNavigate }: { onNavigate?: (path: string) => void }) {
  const { user } = useSession();
  const on = betaEnabled();
  // In der Entwicklung ist der Sync immer an.
  const locked = import.meta.env.DEV;
  const change = async (next: boolean) => {
    if (!next && (user || getSyncConfig())) {
      const ok = await confirmDialog('Sync ausschalten? Der Abgleich stoppt auf diesem Gerät. Deine Notizen, dein Konto und die Schlüssel bleiben erhalten; beim Wiedereinschalten geht es weiter.', { confirmLabel: 'Ausschalten' });
      if (!ok) return;
    }
    switchSync(next);
  };
  return (
    <span className="mb-sync-switch">
      <input type="checkbox" role="switch" aria-label="Sync (experimentell)" checked={on} disabled={locked} title={locked ? 'In der Entwicklung immer an' : undefined} onChange={(e) => void change(e.target.checked)} />
      <LegalLinks onNavigate={onNavigate} />
    </span>
  );
}
