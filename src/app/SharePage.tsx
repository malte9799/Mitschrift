import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { LegalLinks } from '@/legal/LegalLinks';
import { ShareEditor } from '@/editor/ShareEditor';
import { isTauri } from '@/platform';
import { getGuestName, guestColor, setGuestName } from '@/sync/guest';
import { SHARE_META, ShareSession, httpShareTransport, parseShareFragment, shareKeyRing, type ShareStatus } from '@/sync/share';
import { apiBase } from '@/sync/transport';
import '@/styles/share.css';

/**
 * Seite `/s/<id>#k=…[&w=…]` für Link-Freigaben: ohne Konto, ohne lokale Speicherung der geteilten Notiz.
 * Der Schlüssel steht nur im Fragment der Adresse; es geht nie in einen Aufruf (die Anfragen an den Server nennen nur die ID).
 */

const MESSAGES: Record<string, { title: string; text: string }> = {
  incomplete: { title: 'Der Link ist unvollständig', text: 'Es fehlt der Schlüssel am Ende des Links (der Teil nach dem „#“). Bitte frag nach dem vollständigen Link.' },
  'bad-key': { title: 'Der Schlüssel passt nicht', text: 'Der Link wurde vermutlich verändert oder gekürzt, deshalb lässt sich die Notiz nicht entschlüsseln. Bitte frag nach dem vollständigen Link.' },
  revoked: { title: 'Dieser Link wurde widerrufen', text: 'Die Person, die ihn geteilt hat, hat die Freigabe beendet. Die Notiz ist über diesen Link nicht mehr erreichbar.' },
  'not-found': { title: 'Diesen Link gibt es nicht', text: 'Prüfe, ob er vollständig kopiert wurde, oder frag nach einem neuen.' },
  denied: { title: 'Der Bearbeiten-Link ist ungültig', text: 'Das Schreib-Geheimnis im Link stimmt nicht. Mit dem reinen Lese-Link kannst du die Notiz trotzdem ansehen.' },
};

function useSession(shareId: string, frag: ReturnType<typeof parseShareFragment>) {
  const [session, setSession] = useState<ShareSession | null>(null);
  const keyId = frag ? `${frag.key}.${frag.writeSecret ?? ''}` : '';
  useEffect(() => {
    if (!frag) return setSession(null);
    let cancelled = false;
    let s: ShareSession | null = null;
    void shareKeyRing(frag.key).then((keys) => {
      if (cancelled) return;
      s = new ShareSession({ keys, transport: httpShareTransport(shareId, apiBase(isTauri), { writeSecret: frag.writeSecret }) });
      s.start();
      setSession(s);
    });
    return () => {
      cancelled = true;
      s?.stop();
      setSession(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareId, keyId]);
  return session;
}

function useStatus(s: ShareSession | null): ShareStatus | null {
  return useSyncExternalStore(
    (l) => (s ? s.subscribe(l) : () => undefined),
    () => s?.getStatus() ?? null,
  );
}

/** Titel der Notiz aus dem Raum (ändert sich, wenn ein Mitglieder-Gerät ihn nachzieht). */
function useTitle(s: ShareSession | null) {
  const [title, setTitle] = useState('');
  useEffect(() => {
    if (!s) return;
    const meta = s.doc.getMap(SHARE_META);
    const read = () => setTitle(s.title);
    read();
    meta.observe(read);
    return () => meta.unobserve(read);
  }, [s]);
  return title;
}

export function SharePage({ shareId }: { shareId: string }) {
  // Einmal beim Laden lesen; das Fragment bleibt in der Adresse (Neuladen funktioniert), wird aber nie an einen Server geschickt.
  const frag = useMemo(() => parseShareFragment(location.hash), []);
  const session = useSession(shareId, frag);
  const status = useStatus(session);
  const title = useTitle(session);
  const [name, setName] = useState(() => getGuestName());
  const guest = useMemo(() => ({ name: name.trim() || 'Gast', color: guestColor(session?.doc.clientID ?? 0) }), [name, session]);

  useEffect(() => {
    document.title = `${title || 'Geteilte Notiz'} – Mitschrift`;
  }, [title]);

  const conn = !frag ? 'incomplete' : (status?.conn ?? 'connecting');
  const failure = MESSAGES[conn];
  const canEdit = status?.role === 'editor' && !status.paused;
  const ready = !failure && !!session && !!status?.synced;

  return (
    <div className="share-page">
      <header className="share-banner" role="banner">
        <span className="mb-about-logo share-logo" aria-hidden="true" />
        <span className="share-banner-text">
          Geteilt über Mitschrift <span aria-hidden="true">·</span> <span className="share-e2e">Ende-zu-Ende-verschlüsselt</span>
        </span>
        {ready && (
          <span className={`share-role${canEdit ? ' is-edit' : ''}`}>{status?.role === 'editor' ? 'Du kannst bearbeiten' : 'Nur ansehen'}</span>
        )}
        {ready && status?.role === 'editor' && (
          <label className="share-name">
            <span>Dein Name</span>
            <input
              value={name}
              maxLength={40}
              onChange={(e) => {
                setName(e.target.value);
                setGuestName(e.target.value);
              }}
              aria-label="Dein Name für andere Bearbeiter"
            />
          </label>
        )}
      </header>

      <main className="share-main">
        {failure && (
          <div className="share-state" role="alert">
            <h1>{failure.title}</h1>
            <p>{failure.text}</p>
          </div>
        )}
        {!failure && !ready && (
          <div className="share-state" role="status">
            <p>Wird geladen und entschlüsselt …</p>
          </div>
        )}
        {ready && session && status && (
          <>
            {status.paused && (
              <p className="share-notice" role="status">
                Diese Freigabe ist pausiert, weil das Abo der teilenden Person abgelaufen ist. Du kannst lesen; Änderungen sind gerade nicht möglich.
              </p>
            )}
            {status.conn === 'offline' && (
              <p className="share-notice" role="status">
                Keine Verbindung – es wird weiter versucht.{status.role === 'editor' && status.pending > 0 ? ' Deine letzten Änderungen werden nachgereicht.' : ''}
              </p>
            )}
            {status.error && <p className="share-notice is-error" role="alert">{status.error}</p>}
            <h1 className="share-title">{title || 'Ohne Titel'}</h1>
            <ShareEditor doc={session.doc} awareness={session.awareness} editable={canEdit} guest={guest} />
          </>
        )}
      </main>

      <footer className="share-foot">
        <LegalLinks />
        <a href="/">Mitschrift</a>
      </footer>
    </div>
  );
}
