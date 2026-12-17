import { openLogin, openKeyDialog, useKeyState, useSession } from '@/account';
import { useVaultState, setVaultManagerOpen } from '@/storage/vault';
import { currentLinkTarget, currentVaultName, dismissGoneNotice, useGoneNotices, useMyRole, useLinkError, useSyncConfig, useSyncGate, useSyncStatus } from '@/sync';
import { CloudBadge } from './CloudBadge';
import { useVaultSyncActions } from './vaultSyncActions';

/**
 * Einstellungen → Sync: Sync ist eine Option je Vault. Hier für den offenen Vault ein- und ausschalten, Zustand ansehen.
 * (Weitere Vaults und „In der Cloud“: Vaults verwalten.)
 */
export function SyncSettings() {
  const vault = useVaultState();
  const status = useSyncStatus();
  const gate = useSyncGate();
  const role = useMyRole();
  const link = useSyncConfig();
  const linkError = useLinkError();
  const keyState = useKeyState();
  const { user } = useSession();
  const gone = useGoneNotices();
  const sync = useVaultSyncActions();

  if (vault.kind !== 'browser' && vault.kind !== 'folder') return <span className="mb-settings-value">Für diesen Speicherort nicht verfügbar</span>;

  const target = currentLinkTarget();
  const name = currentVaultName();
  const pending = status.pending ? ` · ${status.pending} ausstehende Änderungen` : '';
  const text =
    gate === 'signed-out'
      ? 'Nicht angemeldet – bitte anmelden, um zu synchronisieren.'
      : gate === 'locked'
        ? 'Gesperrt – dieses Gerät braucht den Schlüssel deines Kontos, bevor der Sync läuft.'
        : gate === 'waiting'
          ? 'Warte auf Freigabe durch ein anderes deiner Geräte. Das geht automatisch, sobald eines online ist.'
          : gate === 'removed'
            ? 'Kein Zugriff auf die Cloud-Kopie dieses Vaults.'
            : gate === 'error'
              ? 'Die Schlüssel des Vaults konnten nicht geladen werden.'
              : status.paused
                ? 'Sync pausiert – dein Abo ist abgelaufen. Lesen geht weiter, deine Änderungen bleiben auf diesem Gerät und gehen raus, sobald du wieder ein Abo hast.'
                : status.seeding
                  ? `Lade Notizen hoch … ${status.seeding.done} / ${status.seeding.total}`
                  : status.conn === 'online'
                    ? status.pending
                      ? `Verbunden${pending}`
                      : 'Verbunden · alles synchron'
                    : status.conn === 'connecting'
                      ? 'Verbinde …'
                      : status.conn === 'denied'
                        ? status.denied === 401
                          ? 'Nicht angemeldet – bitte anmelden, um zu synchronisieren.'
                          : 'Kein Zugriff auf die Cloud-Kopie dieses Vaults.'
                        : `Offline${pending}`;

  return (
    <div style={{ display: 'grid', gap: 8, maxWidth: 460 }}>
      {gone.map((n) => (
        <span key={n.at} className="mb-settings-btns" style={{ flexWrap: 'wrap', alignItems: 'center' }} role="note">
          <span>Die Cloud-Kopie von „{n.name}“ wurde gelöscht – der Vault ist nicht mehr synchronisiert. Deine Notizen sind unverändert.</span>
          <button type="button" className="b-btn" onClick={() => dismissGoneNotice(n.at)}>
            OK
          </button>
        </span>
      ))}
      <span className="mb-settings-value">
        Sync ist eine Option je Vault: „{name}“ wird als Ganzes Ende-zu-Ende-verschlüsselt zwischen deinen eigenen Geräten abgeglichen. Tags und Bilder bleiben auf dem Gerät.
      </span>
      {!link ? (
        <>
          {linkError ? (
            <span role="alert">Der Sync-Status dieses Vaults ließ sich nicht lesen. {linkError.message} Bis das geklärt ist, lässt sich der Sync hier nicht einschalten.</span>
          ) : (
            <span role="status">Sync für diesen Vault ist aus.</span>
          )}
          <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="b-btn b-btn-primary" disabled={sync.busy || !target || !!linkError} onClick={() => target && void sync.turnOn(target, name)}>
              {user ? 'Sync einschalten' : 'Anmelden und Sync einschalten'}
            </button>
            <button type="button" className="b-btn" onClick={() => setVaultManagerOpen(true)}>
              Vaults verwalten …
            </button>
          </span>
          <span className="mb-settings-value">Auf einem weiteren Gerät findest du ihn danach unter „Vaults verwalten → In der Cloud“.</span>
        </>
      ) : (
        <>
          <span role="status" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <CloudBadge live />
            {text}
          </span>
          {(gate === 'signed-out' || (status.conn === 'denied' && status.denied === 401)) && (
            <span className="mb-settings-btns">
              <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
                Anmelden
              </button>
            </span>
          )}
          {gate === 'locked' && (
            <span className="mb-settings-btns">
              <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog(keyState === 'setup' ? 'setup' : 'unlock', 'Entsperre dieses Gerät, damit der Sync starten kann.')}>
                {keyState === 'setup' ? 'Einrichten' : 'Entsperren'}
              </button>
            </span>
          )}
          {role && role !== 'owner' && <span className="mb-settings-value">Du bist hier nicht Besitzer – nur Besitzer können die Cloud-Kopie löschen.</span>}
          <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="b-btn" disabled={sync.busy || !target} onClick={() => target && void sync.turnOff(target, name)}>
              Sync ausschalten …
            </button>
            <button type="button" className="b-btn" onClick={() => setVaultManagerOpen(true)}>
              Vaults verwalten …
            </button>
          </span>
        </>
      )}
      {sync.error && <span role="alert">{sync.error}</span>}
      {sync.modal}
    </div>
  );
}
