import { useEffect, useState } from 'react';
import { authClient } from './client';
import { useSession } from './useSession';

const MAX_NAME = 80;

/** Einstellungen → Konto → Profil: Anzeigename und E-Mail-Adresse (Wechsel mit Code an die neue Adresse). */
export function ProfileSettings() {
  const { user, refetch } = useSession();
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'view' | 'new' | 'code'>('view');
  const [newEmail, setNewEmail] = useState('');
  const [code, setCode] = useState('');
  const [done, setDone] = useState('');

  const current = user?.name ?? '';
  useEffect(() => setName(current), [current]);

  if (!user) return <span className="mb-settings-value">Bitte anmelden.</span>;

  async function saveName() {
    setBusy(true);
    setError('');
    const { error: err } = await authClient.updateUser({ name: name.trim() });
    setBusy(false);
    if (err) return setError(err.message || 'Der Name konnte nicht gespeichert werden.');
    await refetch();
    setSavedName(true);
    window.setTimeout(() => setSavedName(false), 1500);
  }

  async function sendCode() {
    setBusy(true);
    setError('');
    const { error: err } = await authClient.emailOtp.requestEmailChange({ newEmail: newEmail.trim() });
    setBusy(false);
    if (err) return setError(err.message || 'Der Code konnte nicht gesendet werden.');
    setStep('code');
  }

  async function confirm() {
    setBusy(true);
    setError('');
    const { error: err } = await authClient.emailOtp.changeEmail({ newEmail: newEmail.trim(), otp: code.trim() });
    setBusy(false);
    if (err) return setError(err.message || 'Der Code ist falsch oder abgelaufen.');
    await refetch();
    setDone(newEmail.trim());
    setStep('view');
    setNewEmail('');
    setCode('');
  }

  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 460 }} aria-label="Profil">
      <form
        style={{ display: 'grid', gap: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && name.trim() !== current) void saveName();
        }}
      >
        <label style={{ display: 'grid', gap: 4 }}>
          <span className="mb-settings-value">Anzeigename (sehen die Personen, mit denen du teilst)</span>
          <input value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} placeholder="Dein Name" aria-label="Anzeigename" autoComplete="name" />
        </label>
        <span className="mb-settings-btns">
          <button type="submit" className="b-btn" disabled={busy || name.trim() === current}>
            {savedName ? 'Gespeichert' : 'Namen speichern'}
          </button>
        </span>
      </form>

      <div style={{ display: 'grid', gap: 6 }}>
        <span>
          E-Mail-Adresse: {user.email}
          {done && <span className="mb-settings-value"> · geändert auf {done}</span>}
        </span>
        {step === 'view' && (
          <span className="mb-settings-btns">
            <button type="button" className="b-btn" onClick={() => (setStep('new'), setDone(''), setError(''))}>
              E-Mail-Adresse ändern
            </button>
          </span>
        )}
        {step === 'new' && (
          <form
            style={{ display: 'grid', gap: 6 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void sendCode();
            }}
          >
            <input type="email" required autoComplete="email" placeholder="Neue E-Mail-Adresse" aria-label="Neue E-Mail-Adresse" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoFocus />
            <span className="mb-settings-value">Wir schicken einen 6-stelligen Code an die neue Adresse. Deine Verschlüsselung, deine Vaults und Freigaben bleiben unverändert.</span>
            <span className="mb-settings-btns">
              <button type="submit" className="b-btn b-btn-primary" disabled={busy || !newEmail.trim()}>
                Code senden
              </button>
              <button type="button" className="b-btn" onClick={() => (setStep('view'), setError(''))}>
                Abbrechen
              </button>
            </span>
          </form>
        )}
        {step === 'code' && (
          <form
            style={{ display: 'grid', gap: 6 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && code.length === 6) void confirm();
            }}
          >
            <span className="mb-settings-value">Der Code ist an {newEmail.trim()} unterwegs (5 Minuten gültig). Gibt es das Konto dort schon, kommt keiner an.</span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="000000"
              aria-label="Code"
              value={code}
              autoFocus
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
            <span className="mb-settings-btns">
              <button type="submit" className="b-btn b-btn-primary" disabled={busy || code.length !== 6}>
                Adresse ändern
              </button>
              <button type="button" className="b-btn" onClick={() => (setStep('new'), setCode(''), setError(''))}>
                Andere Adresse
              </button>
            </span>
          </form>
        )}
      </div>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
