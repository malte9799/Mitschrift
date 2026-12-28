import { useSyncExternalStore } from 'react';
import { getKeychainStatus, subscribeKeychainStatus } from '@/account/keystore';
import { isMac } from '@/platform/openFile';

/**
 * Hinweis zum Schlüsselbund-Dialog von macOS. Den Text des Systemdialogs kann die App nicht ändern; deshalb erklärt sie
 * hier, was er will: Der Geräteschlüssel für Konto und Sync zieht einmalig aus dem Schlüsselbund in eine geschützte Datei
 * um (siehe `keystore.ts`). Die Notizen selbst brauchen ihn nicht.
 */
export function KeychainBanner() {
  const status = useSyncExternalStore(subscribeKeychainStatus, getKeychainStatus, getKeychainStatus);
  if (status === 'ok') return null;
  const system = isMac ? 'macOS' : 'Das System';
  return (
    <div className="vault-import keychain-banner" role={status === 'denied' ? 'alert' : 'status'} aria-live="polite">
      {status === 'waiting' ? (
        <>
          <strong>{system} fragt nach dem Schlüsselbund</strong>
          <span>
            Mitschrift holt dort einmalig den Schlüssel für Konto und Sync ab, damit nach Updates nicht mehr gefragt wird. Bitte „Immer erlauben“
            wählen. Deine Notizen brauchen ihn nicht und bleiben offen.
          </span>
        </>
      ) : (
        <>
          <strong>Kein Zugriff auf den Schlüsselbund</strong>
          <span>Konto und Sync bleiben auf diesem Gerät aus, deine Notizen sind nicht betroffen. Starte Mitschrift neu und wähle „Immer erlauben“.</span>
        </>
      )}
    </div>
  );
}
