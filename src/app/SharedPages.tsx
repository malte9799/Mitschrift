import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { authHeaders, openKeyDialog, openLogin, useKeyState, useSession } from '@/account';
import { isTauri } from '@/platform';
import { guestColor } from '@/sync/guest';
import { ShareSession, httpShareTransport, shareKeyRing } from '@/sync/share';
import { fetchSharedOne, markSeen, useSharedWithMe, type SharedItem } from '@/sync/sharing';
import { apiBase } from '@/sync/transport';
import { betaEnabled } from '@/sync/beta';
import { ShareBody, useStatus, useTitle } from './SharePage';
import type { LayoutContext } from './AppLayout';
import '@/styles/share.css';

const KIND_LABEL = { note: 'Notiz', folder: 'Ordner' } as const;
const ROLE_LABEL = { viewer: 'Kann lesen', editor: 'Kann bearbeiten' } as const;

function Bar({ title, sub }: { title: string; sub?: string }) {
  const { sidebarOpen, toggleSidebar } = useOutletContext<LayoutContext>();
  return (
    <header className="note-bar graph-bar">
      <div className="note-bar-left">
        <button type="button" className="icon-btn" onClick={toggleSidebar} aria-label={sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden'}>
          <Icon name="menu" />
        </button>
        <h1 className="graph-title">{title}</h1>
        {sub && <span className="graph-stats">{sub}</span>}
      </div>
    </header>
  );
}

/** Voraussetzungen für „Mit mir geteilt“: Konto und entsperrte Schlüssel. Gibt eine Meldung zurück, solange etwas fehlt. */
function useGate() {
  const { user } = useSession();
  const keys = useKeyState();
  if (!betaEnabled()) return { ready: false, node: <p className="trash-hint">Teilen ist Teil von „Sync (experimentell)“. Schalte ihn in den Einstellungen ein.</p> };
  if (user === undefined) return { ready: false, node: <p className="trash-hint">Wird geladen …</p> };
  if (!user)
    return {
      ready: false,
      node: (
        <div className="trash-empty">
          <Icon name="lock" />
          <p>Melde dich an, um zu sehen, was andere mit dir geteilt haben.</p>
          <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin('Melde dich an, um geteilte Notizen zu öffnen.')}>
            Anmelden
          </button>
        </div>
      ),
    };
  if (keys !== 'ready')
    return {
      ready: false,
      node: (
        <div className="trash-empty">
          <Icon name="lock" />
          <p>Entsperre deinen Konto-Schlüssel, um geteilte Notizen zu öffnen.</p>
          <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog(keys === 'setup' ? 'setup' : 'unlock')}>
            Schlüssel entsperren
          </button>
        </div>
      ),
    };
  return { ready: true, node: null, name: user.name };
}

/** `/geteilt`: Notizen und Ordner, die andere mit meinem Konto geteilt haben. */
export function SharedListPage() {
  const gate = useGate();
  const shared = useSharedWithMe(gate.ready);
  return (
    <div className="cal-screen">
      <Bar title="Mit mir geteilt" sub={gate.ready ? (shared.items.length === 1 ? '1 Eintrag' : `${shared.items.length} Einträge`) : undefined} />
      <main className="cal-page trash-page">
        {!gate.ready ? (
          gate.node
        ) : shared.items.length === 0 ? (
          <div className="trash-empty">
            <Icon name="group" />
            <p>{shared.loading ? 'Wird geladen …' : 'Noch nichts geteilt. Wenn dich jemand zu einer Notiz oder einem Ordner einlädt, erscheint sie hier.'}</p>
          </div>
        ) : (
          <ul className="trash-list">
            {shared.items.map((i) => (
              <li key={i.shareId} className="trash-item">
                <div className="trash-text">
                  <Link className="trash-title" to={`/geteilt/${i.shareId}`}>
                    {i.title ?? (i.status === 'pending' ? 'Einladung wartet auf Freigabe' : `${KIND_LABEL[i.kind]} ohne Titel`)}
                  </Link>
                  <span className="trash-meta">
                    {KIND_LABEL[i.kind]} von {i.ownerName || i.ownerEmail} · {ROLE_LABEL[i.role]}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

/** `/geteilt/<id>`: eine mit mir geteilte Notiz oder einen Ordner öffnen (im Gast-Editor, lesen oder bearbeiten je nach Rolle). */
export function SharedViewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const gate = useGate();
  const [item, setItem] = useState<SharedItem | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!gate.ready) return;
    let live = true;
    setItem(undefined);
    fetchSharedOne(id).then(
      (i) => live && (setItem(i), markSeen(id)),
      () => live && (setItem(null), setFailed(true)),
    );
    return () => void (live = false);
  }, [id, gate.ready]);

  const session = useMemo(() => {
    if (!item?.key) return null;
    return { key: item.key, version: item.keyVersion };
  }, [item]);
  const [live, setLive] = useState<ShareSession | null>(null);
  const [keyFailed, setKeyFailed] = useState(false);
  useEffect(() => {
    if (!session) return setLive(null);
    let cancelled = false;
    let s: ShareSession | null = null;
    setKeyFailed(false);
    shareKeyRing(session.key).then(
      (keys) => {
        if (cancelled) return;
        s = new ShareSession({ keys, transport: httpShareTransport(id, apiBase(isTauri), { member: true, keyVersion: session.version, headers: authHeaders }) });
        s.start();
        setLive(s);
      },
      () => !cancelled && setKeyFailed(true),
    );
    return () => {
      cancelled = true;
      s?.stop();
      setLive(null);
    };
  }, [id, session]);
  const status = useStatus(live);
  const title = useTitle(live);
  const guest = useMemo(() => ({ name: gate.ready ? (gate.name ?? 'Gast') : 'Gast', color: guestColor(live?.doc.clientID ?? 0) }), [gate, live]);

  const canEdit = status?.role === 'editor' && !status.paused;
  const ready = !!live && !!status?.synced;
  let message = '';
  if (failed || item === null) message = 'Diese Freigabe gibt es nicht, oder sie ist nicht für dein Konto.';
  else if (item && item.status === 'pending') message = 'Du bist eingeladen. Die Person muss das Teilen auf einem ihrer Geräte noch freigeben – das geschieht, sobald Mitschrift dort geöffnet ist.';
  else if (keyFailed) message = 'Die Freigabe ließ sich nicht entschlüsseln. Versuche es später noch einmal oder lass dich erneut einladen.';
  else if (item && !item.key) message = 'Der Schlüssel für diese Freigabe ließ sich nicht öffnen. Bitte lass dich erneut einladen.';
  else if (status?.conn === 'revoked') message = 'Das Teilen wurde beendet.';
  else if (status?.conn === 'denied' || status?.conn === 'bad-key') message = 'Dein Zugriff wurde erneuert oder entzogen. Öffne die Liste „Mit mir geteilt“ noch einmal.';

  return (
    <div className="cal-screen">
      <Bar title={title || item?.title || 'Geteilt'} sub={item ? `${KIND_LABEL[item.kind]} von ${item.ownerName || item.ownerEmail}${ready ? ` · ${canEdit ? 'du kannst bearbeiten' : 'nur ansehen'}` : ''}` : undefined} />
      <main className="cal-page share-main shared-view">
        {item?.ownerKeyChanged && (
          <p className="share-notice" role="alert">
            <strong>Achtung:</strong> Der Schlüssel der Besitzerin bzw. des Besitzers ({item.ownerName || item.ownerEmail}) hat sich geändert. Das ist normal, wenn sie oder er ein neues Konto eingerichtet hat, kann aber auch ein Angriff sein. Frage über einen anderen Weg nach, bevor du hier etwas Vertrauliches schreibst.
          </p>
        )}
        {item && item.key && !item.keyAuthenticated && !item.ownerKeyChanged && <p className="share-notice">Ältere Freigabe – Herkunft nicht bestätigt. Lass dich bei Bedarf neu einladen.</p>}
        {!gate.ready ? (
          gate.node
        ) : message ? (
          <div className="share-state" role="alert">
            <p>{message}</p>
            <p>
              <button type="button" className="b-btn" onClick={() => navigate('/geteilt')}>
                Zu „Mit mir geteilt“
              </button>
            </p>
          </div>
        ) : !ready ? (
          <p className="share-state" role="status">
            Wird geladen und entschlüsselt …
          </p>
        ) : (
          <>
            {status?.paused && <p className="share-notice">Pausiert, weil das Abo der teilenden Person abgelaufen ist. Du kannst lesen.</p>}
            {status?.conn === 'offline' && <p className="share-notice">Keine Verbindung – es wird weiter versucht.</p>}
            {live!.kind !== 'folder' && <h1 className="share-title">{title || 'Ohne Titel'}</h1>}
            <ShareBody session={live!} editable={canEdit} guest={guest} />
          </>
        )}
      </main>
    </div>
  );
}
