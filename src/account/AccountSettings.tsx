import { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '@/ui/Dialog';
import { authClient, clearToken } from './client';
import { openKeyDialog } from './keyDialogStore';
import { forgetKeys, useKeyState } from './keyState';
import { openLogin } from './loginStore';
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

/** Abmelden auf diesem Gerät: Sitzung beenden, Token und Schlüssel dieses Kontos vergessen. */
async function signOutHere(refetch: () => Promise<unknown>) {
  await authClient.signOut().catch(() => undefined);
  await clearToken();
  // Die Schlüssel dieses Kontos bleiben nicht auf einem abgemeldeten Gerät.
  await forgetKeys().catch(() => undefined);
  await refetch();
}

/** Einstellungen → Konto: „Anmelden“ bzw. „Abmelden“ neben dem Namen. */
export function SignInOutButton() {
  const { user, refetch } = useSession();
  if (!user)
    return (
      <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
        Anmelden
      </button>
    );
  return (
    <button type="button" className="b-btn" onClick={() => void signOutHere(refetch)}>
      Abmelden
    </button>
  );
}

/** Einstellungen → Konto → Sicherheit: Stand der Verschlüsselung in einem Satz. */
export function encryptionText(state: ReturnType<typeof useKeyState>): string {
  if (state === 'ready') return 'Eingerichtet und auf diesem Gerät entsperrt. Inhalte verlassen das Gerät nur verschlüsselt.';
  if (state === 'locked') return 'Gesperrt: Dieses Gerät kennt den Schlüssel deines Kontos noch nicht.';
  if (state === 'setup') return 'Noch nicht eingerichtet. Nötig für Sync und Teilen.';
  return 'Wird geprüft …';
}

/** Die passende Aktion zur Verschlüsselung (einrichten oder entsperren); eingerichtet: nichts. */
export function EncryptionAction() {
  const state = useKeyState();
  if (state === 'setup')
    return (
      <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog('setup')}>
        Einrichten
      </button>
    );
  if (state === 'locked')
    return (
      <span className="mb-settings-btns">
        <button type="button" className="b-btn" onClick={() => openKeyDialog('recovery')}>
          Mit Schlüssel …
        </button>
        <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog('unlock')}>
          Entsperren
        </button>
      </span>
    );
  return state === 'ready' ? <span className="st-ok">Aktiv</span> : null;
}

/** Einstellungen → Konto → Geräte: angemeldete Geräte (Sitzungen), einzeln oder überall abmelden. */
export function DevicesSettings() {
  const { user, sessionId, refetch } = useSession();
  const [devices, setDevices] = useState<DeviceSession[] | null>(null);
  const [error, setError] = useState('');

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

  async function revoke(d: DeviceSession) {
    if (d.id === sessionId) return signOutHere(refetch);
    await authClient.revokeSession({ token: d.token });
    await load();
  }

  async function signOutEverywhere() {
    if (!(await confirmDialog('Auf allen Geräten abmelden, auch auf diesem?', { confirmLabel: 'Überall abmelden' }))) return;
    await authClient.revokeSessions();
    await signOutHere(refetch);
  }

  return (
    <div className="st-block">
      <div className="st-list" role="list" aria-label="Geräte">
        {devices === null && !error && <span className="mb-settings-value">Lädt …</span>}
        {devices?.map((d) => (
          <div key={d.id} className="st-item" role="listitem">
            <span className="st-item-text">
              {describeAgent(d.userAgent)}
              {d.id === sessionId && <span className="st-tag">Dieses Gerät</span>}
              <span className="mb-settings-value">Zuletzt aktiv {ago(d.updatedAt)}</span>
            </span>
            <button type="button" className="b-btn" onClick={() => void revoke(d)}>
              Abmelden
            </button>
          </div>
        ))}
      </div>
      {devices && devices.length > 1 && (
        <span className="mb-settings-btns">
          <button type="button" className="b-btn" onClick={() => void signOutEverywhere()}>
            Überall abmelden …
          </button>
        </span>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
