import { useEffect, useRef, useState } from 'react';
import { useFocusTrap } from '@/ui/useFocusTrap';
import { ApiError, openKeyDialog, openLogin, useBilling, useKeyState, useSession } from '@/account';
import { BillingSettings } from '@/account/BillingViews';
import { fetchBilling } from '@/account/billing';
import { choiceDialog, confirmDialog } from '@/ui/Dialog';
import { disableSyncFor, enableSyncFor } from '@/sync';
import type { LinkTarget } from '@/sync/vaultLink';

/** Hinweis mit der Abo-Ansicht, wenn jemand ohne Abo den Sync einschalten will. */
function SubscriptionModal({ userId, onClose }: { userId: string; onClose: () => void }) {
  const cardRef = useRef<HTMLDivElement>(null);
  useFocusTrap(cardRef, true, () => cardRef.current?.querySelector<HTMLElement>('.vm-actions button'));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="vm-modal" onMouseDown={onClose}>
      <div ref={cardRef} className="vm-card" role="dialog" aria-modal="true" aria-label="Abo" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Für den Sync brauchst du ein Abo</h2>
        <p className="vm-note" style={{ marginBottom: 12 }}>
          Ohne Abo bleibt alles lokal auf diesem Gerät – nichts geht verloren. Mit einem Abo hältst du deine Vaults auf allen deinen Geräten aktuell.
        </p>
        <BillingSettings userId={userId} />
        <div className="vm-actions">
          <button type="button" className="b-btn" onClick={onClose} autoFocus>
            Schließen
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Sync für einen Vault ein- und ausschalten, mit allen Rückfragen: Anmelden, Schlüssel entsperren, Abo (sonst die Abo-Ansicht),
 * beim Ausschalten „Cloud-Kopie behalten oder löschen“. `modal` irgendwo in die Oberfläche setzen.
 */
export function useVaultSyncActions() {
  const { user } = useSession();
  const keyState = useKeyState();
  const billing = useBilling(user?.id);
  const [abo, setAbo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** `true`, wenn der Sync danach an ist. */
  async function turnOn(target: LinkTarget, name: string): Promise<boolean> {
    setError('');
    const why = 'Melde dich an und entsperre dein Konto, um diesen Vault zwischen deinen Geräten zu synchronisieren.';
    if (!user) return openLogin(why), false;
    if (keyState === 'setup') return openKeyDialog('setup', why), false;
    if (keyState !== 'ready') return openKeyDialog('unlock', why), false;
    setBusy(true);
    try {
      // Frisch fragen statt den Stand vom Öffnen zu nehmen: Abo kann inzwischen gekauft oder freigeschaltet sein.
      // Lässt sich der Stand nicht laden, sperrt das nichts – der Server entscheidet.
      const fresh = await fetchBilling().catch(() => billing);
      if (fresh && !fresh.active) return setAbo(true), false;
      await enableSyncFor(target, name);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 403 && /Abo/.test(e.message)) setAbo(true);
      else setError(e instanceof Error ? e.message : 'Der Sync ließ sich nicht einschalten.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** `true`, wenn der Sync danach aus ist. */
  async function turnOff(target: LinkTarget, name: string): Promise<boolean> {
    setError('');
    const choice = await choiceDialog(
      `Sync für „${name}“ ausschalten?\nDie Notizen auf diesem Gerät bleiben erhalten. Was soll mit der Cloud-Kopie passieren?`,
      [
        { value: 'keep', label: 'Cloud-Kopie behalten (andere Geräte synchronisieren weiter)' },
        { value: 'delete', label: 'Cloud-Kopie löschen …', danger: true },
      ],
    );
    if (!choice) return false;
    if (
      choice === 'delete' &&
      !(await confirmDialog(
        `Die Cloud-Kopie von „${name}“ wird gelöscht. Auf deinen anderen Geräten bleiben die Notizen erhalten, werden aber nicht mehr abgeglichen. Das lässt sich nicht rückgängig machen.`,
        { confirmLabel: 'Cloud-Kopie löschen', danger: true },
      ))
    ) {
      return false;
    }
    setBusy(true);
    try {
      await disableSyncFor(target, choice);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Der Sync ließ sich nicht ausschalten.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const modal = abo && user ? <SubscriptionModal userId={user.id} onClose={() => setAbo(false)} /> : null;
  return { turnOn, turnOff, busy, error, modal };
}
