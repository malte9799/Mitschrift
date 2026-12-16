import { useEffect, useState } from 'react';
import { ApiError, api, openLogin, useSession } from '@/account';
import { useVaultState } from '@/storage/vault';
import { buildLink, completePendingJoin, createInviteLink, createSpace, getSyncConfig, leaveSpace, parseLink, setPendingJoin, useSyncStatus } from '@/sync';

const ROLE_LABEL = { owner: 'Besitzer', editor: 'Bearbeiten', viewer: 'Nur lesen' } as const;

/** Einstellungen „Sync (Prototyp)“: Bereich erstellen/beitreten (mit Konto), Status, Einladungen, trennen. Nur im App-/Browser-Speicher. */
export function SyncSettings() {
  const vault = useVaultState();
  const status = useSyncStatus();
  const { user } = useSession();
  const [config, setConfig] = useState(getSyncConfig);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [role, setRole] = useState<keyof typeof ROLE_LABEL | null>(null);
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [invite, setInvite] = useState('');

  const spaceId = config?.spaceId;
  const userId = user?.id;
  useEffect(() => {
    setRole(null);
    if (!spaceId || !userId) return;
    void api<{ role: keyof typeof ROLE_LABEL }>('GET', `/api/spaces/${encodeURIComponent(spaceId)}/me`).then(
      (r) => setRole(r.role),
      () => setRole(null),
    );
  }, [spaceId, userId]);

  if (vault.kind !== 'browser') return <span className="mb-settings-value">Nur im App-Speicher verfügbar</span>;

  const reloadSoon = () => window.setTimeout(() => location.reload(), 150);
  const copy = (key: string, text: string) => void navigator.clipboard.writeText(text).then(() => (setCopied(key), window.setTimeout(() => setCopied(''), 1500)));

  if (!config) {
    return (
      <div className="mb-settings-btns" style={{ flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          className="b-btn"
          onClick={() => {
            if (!user) return openLogin('Melde dich an, um einen Sync-Bereich zu erstellen.');
            setError('');
            createSpace().then(
              (c) => (setConfig(c), reloadSoon()),
              (e) => setError(e instanceof ApiError ? e.message : 'Der Bereich konnte nicht erstellt werden.'),
            );
          }}
        >
          {user ? 'Bereich erstellen' : 'Anmelden und Bereich erstellen'}
        </button>
        <input
          value={input}
          onChange={(e) => (setInput(e.target.value), setError(''))}
          placeholder="Link zum Beitreten einfügen"
          aria-label="Einladungslink"
          style={{ minWidth: 220 }}
        />
        <button
          type="button"
          className="b-btn"
          disabled={!input.trim()}
          onClick={() => {
            const link = parseLink(input);
            if (!link) return setError('Der Link ist ungültig.');
            setPendingJoin(link);
            void completePendingJoin().then((r) => {
              if (r.kind === 'needs-login') openLogin('Melde dich an, um dem Bereich beizutreten.');
              else if (r.kind === 'error') setError(r.message);
              else if (r.kind === 'joined') (setConfig(getSyncConfig()), reloadSoon());
            });
          }}
        >
          Beitreten
        </button>
        {error && <span role="alert">{error}</span>}
      </div>
    );
  }

  const link = buildLink(config);
  const pending = status.pending ? ` · ${status.pending} ausstehende Änderungen` : '';
  const text = status.seeding
    ? `Lade Notizen hoch … ${status.seeding.done} / ${status.seeding.total}`
    : status.conn === 'online'
    ? status.pending
      ? `Verbunden${pending}`
      : 'Verbunden · alles synchron'
    : status.conn === 'connecting'
    ? 'Verbinde …'
    : status.conn === 'denied'
    ? status.denied === 401
      ? 'Nicht angemeldet – bitte anmelden, um zu synchronisieren.'
      : 'Kein Zugriff auf diesen Bereich: Du bist kein Mitglied (mehr), oder der Bereich wurde gelöscht.'
    : `Offline${pending}`;

  return (
    <div style={{ display: 'grid', gap: 8, maxWidth: 420 }}>
      <span role="status">{text}</span>
      {status.conn === 'denied' && status.denied === 401 && (
        <span className="mb-settings-btns">
          <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin()}>
            Anmelden
          </button>
        </span>
      )}
      {role && <span className="mb-settings-value">Deine Rolle: {ROLE_LABEL[role]}</span>}
      <span className="mb-settings-value">Für deine anderen Geräte (nach der Anmeldung):</span>
      <input readOnly value={link} aria-label="Link für eigene Geräte" onFocus={(e) => e.currentTarget.select()} />
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="b-btn" onClick={() => copy('own', link)}>
          {copied === 'own' ? 'Kopiert' : 'Link kopieren'}
        </button>
        <button
          type="button"
          className="b-btn"
          onClick={() => {
            if (!confirm('Sync auf diesem Gerät trennen? Die Notizen bleiben hier erhalten.')) return;
            void leaveSpace().then(() => (setConfig(null), reloadSoon()));
          }}
        >
          Sync trennen
        </button>
      </span>
      {role === 'owner' && (
        <>
          <span className="mb-settings-value">Andere einladen (Link gilt einmal, 7 Tage):</span>
          <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
            <select aria-label="Rolle der Einladung" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as 'editor' | 'viewer')}>
              <option value="editor">Bearbeiten</option>
              <option value="viewer">Nur lesen</option>
            </select>
            <button
              type="button"
              className="b-btn"
              onClick={() =>
                void createInviteLink(config, inviteRole).then(
                  (l) => (setInvite(l), setError('')),
                  (e) => setError(e instanceof ApiError ? e.message : 'Die Einladung konnte nicht erstellt werden.'),
                )
              }
            >
              Einladungslink erstellen
            </button>
          </span>
          {invite && (
            <>
              <input readOnly value={invite} aria-label="Einladungslink" onFocus={(e) => e.currentTarget.select()} />
              <span className="mb-settings-btns">
                <button type="button" className="b-btn" onClick={() => copy('invite', invite)}>
                  {copied === 'invite' ? 'Kopiert' : 'Einladung kopieren'}
                </button>
              </span>
            </>
          )}
        </>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
