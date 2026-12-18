import { useEffect, useState } from 'react';
import { ApiError, api, openLogin, useSession } from '@/account';
import { APP_SCHEMES, type AppScheme } from '@/account/appLoginCore';
import { isTauri } from '@/platform';

/**
 * `/app-login?r=<Anfrage>[&s=<Schema>]`: Die Desktop-App hat den System-Browser hierher geschickt (Ablauf: `account/appLogin.ts`).
 * Hier meldet sich die Person wie im Web an (E-Mail-Code, Google/Apple/…, Passkey) und bestätigt ausdrücklich. Danach geht der
 * Einmal-Code per Deep Link an die App. Der Code steht nur auf der Seite, wenn die Person „App öffnet sich nicht?“ wählt (er ist so
 * nicht beim ersten Hinsehen kopier- oder vorlesbar). Die Seite zeigt, woher die Anfrage kam, nennt keine Adresse weiter (no-referrer)
 * und lässt sich nicht einbetten (GitHub Pages kann keine `frame-ancestors`-Header senden).
 */
interface RequestInfo {
  device: string | null;
  country: string | null;
  createdAt: number;
}

const framed = () => {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
};

export function AppLoginPage() {
  const { user, pending } = useSession();
  const params = new URLSearchParams(location.search);
  const requestId = params.get('r') ?? '';
  const valid = /^[A-Za-z0-9_-]{22}$/.test(requestId);
  const s = params.get('s') ?? 'mitschrift';
  const scheme: AppScheme = (APP_SCHEMES as readonly string[]).includes(s) ? (s as AppScheme) : 'mitschrift';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [info, setInfo] = useState<RequestInfo | null>(null);
  const [infoError, setInfoError] = useState('');
  const isFramed = framed();

  useEffect(() => {
    document.title = 'App anmelden – Mitschrift';
    // Die Anfrage-Kennung steht in der Adresse: Sie soll in keinem Referer an andere Seiten (Anmeldeanbieter, Links) landen.
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  // Woher kam die Anfrage? Erst nach der Anmeldung abrufbar.
  useEffect(() => {
    if (!user || !valid || isTauri || isFramed) return;
    let live = true;
    api<RequestInfo>('GET', `/api/app-login/info?r=${encodeURIComponent(requestId)}`).then(
      (r) => live && setInfo(r),
      (e) => live && setInfoError(e instanceof Error ? e.message : 'Die Anfrage konnte nicht geladen werden.'),
    );
    return () => {
      live = false;
    };
  }, [user, valid, requestId, isFramed]);

  const link = code ? `${scheme}://auth?r=${encodeURIComponent(requestId)}&code=${encodeURIComponent(code)}` : '';

  async function approve() {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ code: string }>('POST', '/api/app-login/approve', { requestId });
      setCode(r.code);
      // Auf Bestätigung durch die Person (Klick), deshalb darf der Browser die App öffnen.
      location.href = `${scheme}://auth?r=${encodeURIComponent(requestId)}&code=${encodeURIComponent(r.code)}`;
    } catch (e) {
      setError(e instanceof ApiError && e.status === 429 ? 'Zu viele Versuche. Bitte warte einen Moment.' : e instanceof Error ? e.message : 'Die Anmeldung hat nicht geklappt.');
    }
    setBusy(false);
  }

  const card = (children: React.ReactNode) => (
    <div className="vault-gate" style={{ position: 'static', minHeight: '100%' }}>
      <div className="vault-gate-card" style={{ textAlign: 'left', display: 'grid', gap: 12 }}>
        <h1 style={{ margin: 0 }}>Mitschrift-App anmelden</h1>
        {children}
      </div>
    </div>
  );

  if (isFramed) return card(<p style={{ margin: 0 }}>Aus Sicherheitsgründen lässt sich diese Seite nicht eingebettet anzeigen. Öffne sie in einem eigenen Browser-Fenster.</p>);
  if (isTauri) return card(<p style={{ margin: 0 }}>Diese Seite ist für den Browser gedacht. Starte die Anmeldung in der App über „Im Browser anmelden“.</p>);
  if (!valid) return card(<p style={{ margin: 0 }}>Dieser Link ist ungültig. Starte die Anmeldung noch einmal in der App.</p>);
  if (cancelled) return card(<p style={{ margin: 0 }}>Abgebrochen. Du kannst dieses Fenster schließen.</p>);
  if (pending) return card(<span className="mb-settings-value">Lädt …</span>);

  if (!user) {
    return card(
      <>
        <p style={{ margin: 0 }}>Melde dich hier an, um danach die Mitschrift-App freizugeben.</p>
        <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
          Anmelden
        </button>
      </>,
    );
  }

  if (code) {
    return card(
      <>
        <p style={{ margin: 0 }}>Die App sollte sich jetzt öffnen. Du kannst dieses Fenster danach schließen.</p>
        <a className="b-btn b-btn-primary" href={link} style={{ textAlign: 'center' }}>
          App öffnen
        </a>
        {!showCode ? (
          <button type="button" className="b-btn" onClick={() => setShowCode(true)}>
            App öffnet sich nicht?
          </button>
        ) : (
          <>
            <span className="mb-settings-value" role="alert">
              Gib diesen Code niemals an andere weiter. Füge ihn nur in deiner eigenen Mitschrift-App ein. Wer ihn hat, kann sich als du anmelden.
            </span>
            <code style={{ wordBreak: 'break-all', userSelect: 'all' }} aria-label="Code für die App">
              {code}
            </code>
            <button
              type="button"
              className="b-btn"
              onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), () => setError('Kopieren war nicht möglich. Markiere den Code und kopiere ihn von Hand.'))}
            >
              {copied ? 'Kopiert' : 'Code kopieren'}
            </button>
          </>
        )}
        {error && <span role="alert">{error}</span>}
      </>,
    );
  }

  return card(
    <>
      <p style={{ margin: 0 }}>
        Mitschrift-App anmelden als <strong>{user.email}</strong>?
      </p>
      <p style={{ margin: 0 }}>
        {info ? (
          <>
            Anfrage von: <strong>{[info.device ?? 'unbekanntes Gerät', info.country].filter(Boolean).join(', ')}</strong>, {new Date(info.createdAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr
          </>
        ) : infoError ? (
          'Zu dieser Anfrage gibt es keine Angaben mehr.'
        ) : (
          'Anfrage wird geladen …'
        )}
      </p>
      <p style={{ margin: 0 }} role="note">
        Nur bestätigen, wenn du die Anmeldung gerade selbst in der App gestartet hast und die Angaben zu deinem Gerät passen.
      </p>
      {infoError && <span role="alert">{infoError}</span>}
      <button type="button" className="b-btn b-btn-primary" disabled={busy || !info} onClick={() => void approve()}>
        Bestätigen
      </button>
      <button type="button" className="b-btn" disabled={busy} onClick={() => setCancelled(true)}>
        Abbrechen
      </button>
      {error && <span role="alert">{error}</span>}
    </>,
  );
}
