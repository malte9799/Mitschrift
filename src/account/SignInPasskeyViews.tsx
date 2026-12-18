import { useEffect, useState } from 'react';
import { confirmDialog } from '@/ui/Dialog';
import { describeAgent } from './AccountSettings';
import { addSignInPasskey, deleteSignInPasskey, listSignInPasskeys, signInPasskeySupported, type SignInPasskey } from './signInPasskey';

const day = (t: number) => (t ? new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** Einstellungen → Konto: Passkeys zum Anmelden (Web). Unabhängig davon, ob das Gerät entsperrt ist. */
export function SignInPasskeySettings() {
  const supported = signInPasskeySupported();
  const [list, setList] = useState<SignInPasskey[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) return;
    listSignInPasskeys().then(setList, () => setError('Die Passkeys konnten nicht geladen werden.'));
  }, [supported]);

  if (!supported) return <span className="mb-settings-value">Hier nicht verfügbar: Passkey-Anmeldung gibt es nur im Browser (mit HTTPS), nicht in der App.</span>;

  return (
    <div className="st-block" aria-label="Anmelde-Passkeys">
      <span className="mb-settings-value">
        Zum Anmelden ohne E-Mail-Code. Das sind andere Passkeys als die zum Entsperren der Verschlüsselung: Ein dort eingerichteter Passkey meldet dich erst an, wenn du ihn hier zusätzlich hinzufügst.
      </span>
      {list?.length === 0 && <span className="mb-settings-value">Noch keiner eingerichtet.</span>}
      <div className="st-list" role="list">
        {list?.map((p) => (
          <div key={p.id} className="st-item" role="listitem">
            <span className="st-item-text">
              {p.name}
              <span className="mb-settings-value">Hinzugefügt am {day(p.createdAt)}</span>
            </span>
            <button
              type="button"
              className="b-btn"
              onClick={() =>
                void (async () => {
                  if (!(await confirmDialog(`Anmelde-Passkey „${p.name}“ entfernen? Damit meldest du dich dann nicht mehr an.`, { confirmLabel: 'Entfernen', danger: true }))) return;
                  try {
                    await deleteSignInPasskey(p.id);
                    setList((l) => l?.filter((x) => x.id !== p.id) ?? null);
                    setError('');
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Das Entfernen hat nicht geklappt.');
                  }
                })()
              }
            >
              Entfernen
            </button>
          </div>
        ))}
      </div>
      <span className="mb-settings-btns">
        <button
          type="button"
          className="b-btn"
          disabled={busy}
          onClick={() =>
            void (async () => {
              setBusy(true);
              setError('');
              try {
                if (await addSignInPasskey(describeAgent(navigator.userAgent))) setList(await listSignInPasskeys());
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Der Passkey konnte nicht hinzugefügt werden.');
              }
              setBusy(false);
            })()
          }
        >
          Passkey zum Anmelden hinzufügen
        </button>
      </span>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
