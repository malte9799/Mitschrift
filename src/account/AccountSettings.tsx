import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '@/ui/Dialog';
import { BillingSettings } from './BillingViews';
import { ApiError, api, authClient, clearToken } from './client';
import { openKeyDialog } from './keyDialogStore';
import { forgetKeys, useKeyState } from './keyState';
import { openLogin } from './loginStore';
import { PasskeySettings } from './PasskeyViews';
import { useSession } from './useSession';

interface DeviceSession {
  id: string;
  token: string;
  userAgent?: string | null;
  updatedAt: string | Date;
}

/** Grobe Beschreibung aus dem User-Agent („Chrome auf macOS“). */
export function describeAgent(ua?: string | null): string {
  if (!ua) return 'Unbekanntes Gerät';
  if (/Tauri|Mitschrift/i.test(ua)) return 'Mitschrift-App';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return os ? `${browser} auf ${os}` : browser;
}

function ago(d: string | Date): string {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 90) return 'gerade eben';
  if (s < 3600) return `vor ${Math.round(s / 60)} Min.`;
  if (s < 86400) return `vor ${Math.round(s / 3600)} Std.`;
  return `vor ${Math.round(s / 86400)} Tagen`;
}

/** Einstellungen → „Konto“: Anmeldung, Geräte (Sitzungen), Abmelden, Konto löschen. */
export function AccountSettings() {
  const { user, sessionId, pending, refetch } = useSession();
  const [devices, setDevices] = useState<DeviceSession[] | null>(null);
  const [error, setError] = useState('');
  const keyState = useKeyState();

  const load = useCallback(async () => {
    const { data, error: err } = await authClient.listSessions();
    if (err) return setError('Die Geräteliste konnte nicht geladen werden.');
    setDevices((data as DeviceSession[]).sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt)));
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (userId) void load();
    else setDevices(null);
  }, [userId, load]);

  if (pending) return <span className="mb-settings-value">Lädt …</span>;
  if (!user) {
    return (
      <div style={{ display: 'grid', gap: 8, maxWidth: 420 }}>
        <span className="mb-settings-value">Nicht angemeldet. Ohne Konto bleibt alles lokal auf diesem Gerät.</span>
        <span className="mb-settings-btns">
          <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
            Anmelden
          </button>
        </span>
      </div>
    );
  }

  async function localSignOut() {
    clearToken();
    // Die Schlüssel dieses Kontos bleiben nicht auf einem abgemeldeten Gerät.
    await forgetKeys().catch(() => undefined);
    await refetch();
  }

  async function signOut() {
    await authClient.signOut();
    await localSignOut();
  }

  async function revoke(d: DeviceSession) {
    if (d.id === sessionId) return signOut();
    await authClient.revokeSession({ token: d.token });
    await load();
  }

  async function signOutEverywhere() {
    if (!(await confirmDialog('Auf allen Geräten abmelden, auch auf diesem?', { confirmLabel: 'Überall abmelden' }))) return;
    await authClient.revokeSessions();
    await localSignOut();
  }

  async function deleteAccount() {
    const ok = await confirmDialog(
      'Konto endgültig löschen? Dein Konto, deine Geräte-Sitzungen und alle Bereiche, die dir gehören (samt den verschlüsselten Daten auf dem Server und den Zugängen der Mitglieder), werden gelöscht. Lokale Notizen auf deinen Geräten bleiben erhalten. Das lässt sich nicht rückgängig machen.',
      { confirmLabel: 'Konto löschen', danger: true },
    );
    if (!ok) return;
    try {
      await api('DELETE', '/api/account');
    } catch (e) {
      return setError(e instanceof ApiError ? e.message : 'Das Konto konnte nicht gelöscht werden.');
    }
    await authClient.signOut().catch(() => undefined);
    await localSignOut();
  }

  return (
    <div style={{ display: 'grid', gap: 12, maxWidth: 460 }}>
      <div>
        <div>{user.name || user.email}</div>
        {user.name && <span className="mb-settings-value">{user.email}</span>}
      </div>
      <div style={{ display: 'grid', gap: 6 }} aria-label="Verschlüsselung">
        <span>
          Verschlüsselung:{' '}
          {keyState === 'ready' ? 'eingerichtet' : keyState === 'locked' ? 'gesperrt (dieses Gerät kennt den Schlüssel noch nicht)' : keyState === 'setup' ? 'noch nicht eingerichtet' : '…'}
        </span>
        <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
          {keyState === 'setup' && (
            <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog('setup')}>
              Verschlüsselung einrichten
            </button>
          )}
          {keyState === 'locked' && (
            <>
              <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog('unlock')}>
                Entsperren
              </button>
              <button type="button" className="b-btn" onClick={() => openKeyDialog('recovery')}>
                Mit Wiederherstellungsschlüssel entsperren
              </button>
            </>
          )}
          {keyState === 'ready' && (
            <>
              <button type="button" className="b-btn" onClick={() => openKeyDialog('approve')}>
                Neues Gerät hinzufügen
              </button>
              <button type="button" className="b-btn" onClick={() => openKeyDialog('regenerate')}>
                Wiederherstellungsschlüssel neu erzeugen
              </button>
            </>
          )}
        </span>
      </div>
      {keyState === 'ready' && <PasskeySettings />}
      <BillingSettings userId={user.id} />
      <div style={{ display: 'grid', gap: 6 }} role="list" aria-label="Geräte">
        {devices?.map((d) => (
          <div key={d.id} role="listitem" style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
            <span>
              {describeAgent(d.userAgent)}
              {d.id === sessionId ? ' (dieses Gerät)' : ''}
              <span className="mb-settings-value"> · {ago(d.updatedAt)}</span>
            </span>
            <button type="button" className="b-btn" onClick={() => void revoke(d)}>
              Abmelden
            </button>
          </div>
        ))}
      </div>
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="b-btn" onClick={() => void signOutEverywhere()}>
          Überall abmelden
        </button>
        <button type="button" className="b-btn b-btn-danger" onClick={() => void deleteAccount()}>
          Konto löschen
        </button>
      </span>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
