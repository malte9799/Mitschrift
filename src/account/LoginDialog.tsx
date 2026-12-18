import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isTauri } from '@/platform';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { api, authClient } from './client';
import { startAppLogin, type AppLoginAttempt } from './appLogin';
import { openKeyDialog } from './keyDialogStore';
import { LegalLinks } from '@/legal/LegalLinks';
import { closeLogin, loginState, subscribeLogin } from './loginStore';
import { conditionalUiSupported, signInPasskeySupported, signInWithPasskey } from './signInPasskey';

const PROVIDERS: Record<string, string> = { google: 'Google', apple: 'Apple', github: 'GitHub', microsoft: 'Microsoft' };

/** Anmelden: E-Mail → 6-stelliger Code (kein Passwort). Dazu Google/Apple/GitHub/Microsoft, wenn der Server sie anbietet. */
export function LoginDialog() {
  const { open, reason } = useSyncExternalStore(subscribeLogin, loginState, loginState);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [providers, setProviders] = useState<string[]>([]);
  // Nur in der App: Anmeldung über den System-Browser (Google/Apple/Passkey/E-Mail dort). `waiting` = Browser ist offen.
  const [waiting, setWaiting] = useState(false);
  const [pasted, setPasted] = useState('');
  const attempt = useRef<AppLoginAttempt | null>(null);
  const dialogRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useFocusTrap(dialogRef, open, () => inputRef.current);

  useEffect(() => {
    if (!open) return;
    setStep('email');
    setCode('');
    setError('');
    setWaiting(false);
    setPasted('');
    // In der App laufen Google/Apple/Passkey über den System-Browser (Knopf „Im Browser anmelden“), nicht über diese Liste.
    if (!isTauri) void api<{ providers: string[] }>('GET', '/api/auth-config').then((c) => setProviders(c.providers), () => setProviders([]));
  }, [open]);

  // Passkey-Vorschlag im Eingabefeld der Adresse (bedingte Oberfläche): wartet im Hintergrund, bis die Person einen Passkey wählt.
  // Ein späterer Aufruf (Knopf „Mit Passkey anmelden“) bricht diese Anfrage ab.
  useEffect(() => {
    if (!open || step !== 'email') return;
    let stop = false;
    void conditionalUiSupported().then(async (ok) => {
      if (!ok || stop) return;
      const res = await signInWithPasskey({ autoFill: true });
      if (stop) return;
      // Fehler im Hintergrund (Server nicht erreichbar, Vorschlag verworfen) bleiben still; der Knopf zeigt sie bei Bedarf.
      if (res.ok) closeLogin();
    });
    return () => {
      stop = true;
    };
  }, [open, step]);

  // Dialog zu (oder Komponente weg): laufenden Browser-Versuch beenden, der Verifier wird vergessen.
  useEffect(() => {
    if (!open) cancelBrowser();
    return cancelBrowser;
  }, [open]);

  function cancelBrowser() {
    attempt.current?.cancel();
    attempt.current = null;
    setWaiting(false);
  }

  async function browserLogin() {
    cancelBrowser();
    setBusy(true);
    setError('');
    try {
      attempt.current = await startAppLogin({
        onSignedIn: () => {
          attempt.current = null;
          setWaiting(false);
          closeLogin();
        },
        onError: setError,
      });
      setWaiting(true);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Die Anmeldung im Browser konnte nicht gestartet werden.');
    }
    setBusy(false);
  }

  async function submitPasted() {
    if (!attempt.current) return;
    setBusy(true);
    setError('');
    const r = await attempt.current.submit(pasted);
    setBusy(false);
    if (r.ok) {
      attempt.current = null;
      setWaiting(false);
      closeLogin();
    } else setError(r.error ?? 'Die Anmeldung hat nicht geklappt.');
  }

  async function passkeyLogin() {
    setBusy(true);
    setError('');
    const res = await signInWithPasskey();
    setBusy(false);
    if (res.ok) closeLogin();
    else if (res.error) setError(res.error);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(dialogRef.current)) {
        e.stopPropagation();
        closeLogin();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  async function sendCode() {
    setBusy(true);
    setError('');
    const { error: err } = await authClient.emailOtp.sendVerificationOtp({ email: email.trim(), type: 'sign-in' });
    setBusy(false);
    if (err) return setError(err.message || 'Der Code konnte nicht gesendet werden.');
    setStep('code');
  }

  async function verify() {
    setBusy(true);
    setError('');
    const { error: err } = await authClient.signIn.emailOtp({ email: email.trim(), otp: code.trim() });
    setBusy(false);
    if (err) return setError(err.message || 'Der Code ist falsch oder abgelaufen.');
    closeLogin(); // die Sitzung meldet sich über useSession; AccountHost setzt einen wartenden Beitritt fort
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="dialog-backdrop" onMouseDown={closeLogin} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.form
            ref={dialogRef}
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Anmelden"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              if (waiting) void submitPasted();
              else void (step === 'email' ? sendCode() : verify());
            }}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.35 }}
            style={{ display: 'grid', gap: 12 }}
          >
            <h2 style={{ margin: 0 }}>Anmelden</h2>
            {reason && <p style={{ margin: 0 }}>{reason}</p>}
            {waiting ? (
              <>
                <p style={{ margin: 0 }}>Der Browser ist geöffnet. Melde dich dort an und bestätige – danach kommst du hierher zurück.</p>
                <span className="mb-settings-value">Falls sich die App nicht öffnet, füge hier den Code von der Seite ein:</span>
                <input type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="Code aus dem Browser" aria-label="Code aus dem Browser" value={pasted} autoFocus onChange={(e) => setPasted(e.target.value)} />
                <button type="submit" className="b-btn b-btn-primary" disabled={busy || !pasted.trim()}>
                  Code einlösen
                </button>
                <button type="button" className="b-btn" onClick={cancelBrowser}>
                  Abbrechen
                </button>
              </>
            ) : step === 'email' ? (
              <>
                <input ref={inputRef} type="email" required autoComplete="email webauthn" placeholder="E-Mail-Adresse" aria-label="E-Mail-Adresse" value={email} onChange={(e) => setEmail(e.target.value)} />
                <button type="submit" className="b-btn b-btn-primary" disabled={busy || !email.trim()}>
                  Code senden
                </button>
                {isTauri && (
                  <button type="button" className="b-btn" disabled={busy} onClick={() => void browserLogin()}>
                    Im Browser anmelden (Google, Apple, Passkey …)
                  </button>
                )}
                {signInPasskeySupported() && (
                  <button type="button" className="b-btn" disabled={busy} onClick={() => void passkeyLogin()}>
                    Mit Passkey anmelden
                  </button>
                )}
                {providers.length > 0 && (
                  <>
                    <span className="mb-settings-value" style={{ textAlign: 'center' }}>
                      oder
                    </span>
                    {providers.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className="b-btn"
                        onClick={() => void authClient.signIn.social({ provider: p as 'google', callbackURL: location.origin + (location.pathname === '/app-login' ? location.pathname + location.search : '/') })}
                      >
                        Weiter mit {PROVIDERS[p] ?? p}
                      </button>
                    ))}
                  </>
                )}
                <button
                  type="button"
                  className="b-btn"
                  onClick={() => {
                    closeLogin();
                    openKeyDialog('pair');
                  }}
                >
                  Mit anderem Gerät anmelden (QR)
                </button>
              </>
            ) : (
              <>
                <p style={{ margin: 0 }}>Wir haben einen 6-stelligen Code an {email.trim()} geschickt.</p>
                <input
                  ref={inputRef}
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
                <button type="submit" className="b-btn b-btn-primary" disabled={busy || code.length !== 6}>
                  Anmelden
                </button>
                <button type="button" className="b-btn" onClick={() => (setStep('email'), setError(''))}>
                  Andere Adresse
                </button>
              </>
            )}
            {error && <span role="alert">{error}</span>}
            <span className="mb-settings-value">
              Ohne Konto bleibt alles auf deinem Gerät. Wie wir mit Daten umgehen: <LegalLinks newTab />.
            </span>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
