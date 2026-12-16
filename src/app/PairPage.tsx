import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { openKeyDialog, openLogin, useKeyState, useSession } from '@/account';
import { OfferJoin, PairApprove } from '@/account/PairViews';
import { parseOfferLink } from '@/account/unlock';

/**
 * `/koppeln#o=…&pk=…`: Das neue Gerät hat den QR-Code eines entsperrten Geräts geöffnet (ohne Anmeldung) und wartet auf dessen Bestätigung.
 * `/koppeln#r=…&pk=…`: Freigabe-Seite für ein neues Gerät (der QR-Code des neuen Geräts führt hierher,
 * z. B. über die Kamera-App). Der Teil nach `#` bleibt im Browser und geht nie an einen Server.
 */
export function PairPage() {
  const { user, pending } = useSession();
  const keyState = useKeyState();
  const navigate = useNavigate();

  useEffect(() => {
    document.title = 'Gerät koppeln – Mitschrift';
  }, []);

  if (parseOfferLink(location.hash)) {
    return (
      <div className="vault-gate" style={{ position: 'static', minHeight: '100%' }}>
        <div className="vault-gate-card" style={{ textAlign: 'left', display: 'grid', gap: 12 }}>
          <h1 style={{ margin: 0 }}>Dieses Gerät hinzufügen</h1>
          <OfferJoin hash={location.hash} onDone={() => navigate('/')} />
        </div>
      </div>
    );
  }

  return (
    <div className="vault-gate" style={{ position: 'static', minHeight: '100%' }}>
      <div className="vault-gate-card" style={{ textAlign: 'left', display: 'grid', gap: 12 }}>
        <h1 style={{ margin: 0 }}>Neues Gerät koppeln</h1>
        {pending || keyState === 'unknown' ? (
          <span className="mb-settings-value">Lädt …</span>
        ) : !user ? (
          <>
            <p style={{ margin: 0 }}>Melde dich auf diesem Gerät an, um ein neues Gerät für dein Konto freizugeben.</p>
            <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
              Anmelden
            </button>
          </>
        ) : keyState === 'ready' ? (
          <PairApprove initialLink={location.hash} onDone={() => navigate('/')} />
        ) : (
          <>
            <p style={{ margin: 0 }}>Dieses Gerät ist noch nicht entsperrt (oder die Verschlüsselung ist nicht eingerichtet). Entsperre es zuerst, dann kannst du das neue Gerät freigeben.</p>
            <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog(keyState === 'setup' ? 'setup' : 'unlock')}>
              {keyState === 'setup' ? 'Verschlüsselung einrichten' : 'Entsperren'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
