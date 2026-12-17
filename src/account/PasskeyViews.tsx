import { useEffect, useState } from 'react';
import { confirmDialog } from '@/ui/Dialog';
import { describeAgent } from './AccountSettings';
import { PasskeyError, addPasskey, listPasskeys, passkeySupport, removePasskey, type PasskeyInfo, type PasskeySupport } from './passkey';

const day = (t: number) => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });

/** Hook: Passkey-Unterstützung dieses Browsers (in der Tauri-App immer `no`). */
export function usePasskeySupport(): PasskeySupport | null {
  const [s, setS] = useState<PasskeySupport | null>(null);
  useEffect(() => {
    let stop = false;
    void passkeySupport().then((v) => !stop && setS(v));
    return () => {
      stop = true;
    };
  }, []);
  return s;
}

/** Passkey anlegen (Face ID / Touch ID), mit Fehlertext. `onAdded` nach Erfolg. */
export function AddPasskeyButton({ primary = false, onAdded }: { primary?: boolean; onAdded: (p: PasskeyInfo) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <button
        type="button"
        className={primary ? 'b-btn b-btn-primary' : 'b-btn'}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError('');
          addPasskey(describeAgent(navigator.userAgent)).then(
            (p) => (setBusy(false), onAdded(p)),
            (e) => (e instanceof PasskeyError && e.code === 'cancelled' ? undefined : setError(e instanceof Error ? e.message : 'Der Passkey konnte nicht angelegt werden.'), setBusy(false)),
          );
        }}
      >
        Passkey hinzufügen (Face ID / Touch ID)
      </button>
      {error && (
        <span role="alert" style={{ flexBasis: '100%' }}>
          {error}
        </span>
      )}
    </>
  );
}

/** Einstellungen → Konto: Passkeys zum Entsperren (nur auf einem entsperrten Gerät, nur wo WebAuthn mit PRF möglich ist). */
export function PasskeySettings() {
  const support = usePasskeySupport();
  const [list, setList] = useState<PasskeyInfo[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (support === 'no' || support === null) return;
    listPasskeys().then(setList, () => setError('Die Passkeys konnten nicht geladen werden.'));
  }, [support]);

  if (support === null) return null;
  if (support === 'no') {
    return (
      <div style={{ display: 'grid', gap: 6 }} aria-label="Passkeys">
        <span>Passkeys zum Entsperren</span>
        <span className="mb-settings-value">Hier nicht verfügbar: Dieser Browser bzw. die App unterstützt keine Passkeys mit Schlüssel-Ableitung. In Safari, Chrome oder Edge mit synchronisiertem Passkey (iCloud-Schlüsselbund, Google-Passwortmanager) geht es.</span>
      </div>
    );
  }
  return (
    <div style={{ display: 'grid', gap: 6 }} aria-label="Passkeys">
      <span>Passkeys zum Entsperren</span>
      {list?.length === 0 && <span className="mb-settings-value">Noch keiner. Mit einem Passkey entsperrst du ein neues Gerät per Face ID oder Touch ID, ohne Wiederherstellungsschlüssel.</span>}
      <div role="list" style={{ display: 'grid', gap: 6 }}>
        {list?.map((p) => (
          <div key={p.credentialId} role="listitem" style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <span>
              {p.label}
              <span className="mb-settings-value"> · {day(p.createdAt)}</span>
            </span>
            <button
              type="button"
              className="b-btn"
              onClick={() =>
                void (async () => {
                  if (!(await confirmDialog(`Passkey „${p.label}“ entfernen? Damit entsperrst du dann nicht mehr.`, { confirmLabel: 'Entfernen', danger: true }))) return;
                  try {
                    await removePasskey(p.credentialId);
                    setList((l) => l?.filter((x) => x.credentialId !== p.credentialId) ?? null);
                  } catch {
                    setError('Das Entfernen hat nicht geklappt.');
                  }
                })()
              }
            >
              Entfernen
            </button>
          </div>
        ))}
      </div>
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        <AddPasskeyButton onAdded={(p) => setList((l) => [...(l ?? []), p])} />
      </span>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
