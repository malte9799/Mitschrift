import { useEffect, useState } from 'react';
import { authClient } from './client';
import { useSession } from './useSession';

const MAX_NAME = 80;

/** Einstellungen → Konto → Profil → Anzeigename: Feld mit Speichern daneben. */
export function NameSetting() {
  const { user, refetch } = useSession();
  const [name, setName] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = user?.name ?? '';
  useEffect(() => setName(current), [current]);
  if (!user) return null;

  async function save() {
    setBusy(true);
    setError('');
    const { error: err } = await authClient.updateUser({ name: name.trim() });
    setBusy(false);
    if (err) return setError(err.message || 'Der Name konnte nicht gespeichert werden.');
    await refetch();
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  }

  const dirty = name.trim() !== current;
  return (
    <form
      className="st-inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && dirty) void save();
      }}
    >
      <input className="st-input" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} placeholder="Dein Name" aria-label="Anzeigename" autoComplete="name" />
      {(dirty || saved) && (
        <button type="submit" className="b-btn" disabled={busy || !dirty}>
          {saved ? 'Gespeichert' : 'Speichern'}
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

/** Einstellungen → Konto → Profil → E-Mail-Adresse: Wechsel mit 6-stelligem Code an die neue Adresse. */
export function EmailSetting() {
  const { user, refetch } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'view' | 'new' | 'code'>('view');
  const [newEmail, setNewEmail] = useState('');
  const [code, setCode] = useState('');
  const [done, setDone] = useState('');
  if (!user) return null;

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

  if (step === 'view')
    return (
      <span className="st-inline">
        {done && <span className="mb-settings-value">Geändert</span>}
        <button type="button" className="b-btn" onClick={() => (setStep('new'), setDone(''), setError(''))}>
          Ändern …
        </button>
      </span>
    );

  return (
    <div className="st-block">
      {step === 'new' ? (
        <form
          className="st-block"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void sendCode();
          }}
        >
          <input className="st-input" type="email" required autoComplete="email" placeholder="Neue E-Mail-Adresse" aria-label="Neue E-Mail-Adresse" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoFocus />
          <span className="mb-settings-value">Wir schicken einen 6-stelligen Code an die neue Adresse. Verschlüsselung, Vaults und Freigaben bleiben, wie sie sind.</span>
          <span className="mb-settings-btns">
            <button type="button" className="b-btn" onClick={() => (setStep('view'), setError(''))}>
              Abbrechen
            </button>
            <button type="submit" className="b-btn b-btn-primary" disabled={busy || !newEmail.trim()}>
              Code senden
            </button>
          </span>
        </form>
      ) : (
        <form
          className="st-block"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && code.length === 6) void confirm();
          }}
        >
          <span className="mb-settings-value">Der Code ist an {newEmail.trim()} unterwegs und 5 Minuten gültig. Gibt es dort schon ein Konto, kommt keiner an.</span>
          <input
            className="st-input st-code"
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
            <button type="button" className="b-btn" onClick={() => (setStep('new'), setCode(''), setError(''))}>
              Andere Adresse
            </button>
            <button type="submit" className="b-btn b-btn-primary" disabled={busy || code.length !== 6}>
              Adresse ändern
            </button>
          </span>
        </form>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
