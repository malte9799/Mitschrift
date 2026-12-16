import { useState } from 'react';
import { useVaultState } from '@/storage/vault';
import { buildLink, createSpace, getSyncConfig, joinSpace, leaveSpace, parseLink, useSyncStatus } from '@/sync';

/** Einstellungen „Sync (Prototyp)“: Bereich erstellen/beitreten, Status, trennen. Nur im App-/Browser-Speicher. */
export function SyncSettings() {
  const vault = useVaultState();
  const status = useSyncStatus();
  const [config, setConfig] = useState(getSyncConfig);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  if (vault.kind !== 'browser') return <span className="mb-settings-value">Nur im App-Speicher verfügbar</span>;

  const reloadSoon = () => window.setTimeout(() => location.reload(), 150);

  if (!config) {
    return (
      <div className="mb-settings-btns" style={{ flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="b-btn" onClick={() => (setConfig(createSpace()), reloadSoon())}>
          Bereich erstellen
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
            const c = parseLink(input);
            if (!c) return setError('Der Link ist ungültig.');
            joinSpace(c);
            setConfig(c);
            reloadSoon();
          }}
        >
          Beitreten
        </button>
        {error && <span role="alert">{error}</span>}
      </div>
    );
  }

  const link = buildLink(config);
  const text =
    status.seeding
      ? `Lade Notizen hoch … ${status.seeding.done} / ${status.seeding.total}`
      : status.conn === 'online'
      ? status.pending
        ? `Verbunden · ${status.pending} ausstehende Änderungen`
        : 'Verbunden · alles synchron'
      : status.conn === 'connecting'
      ? 'Verbinde …'
      : `Offline${status.pending ? ` · ${status.pending} ausstehende Änderungen` : ''}`;

  return (
    <div style={{ display: 'grid', gap: 8, maxWidth: 420 }}>
      <span role="status">{text}</span>
      <input readOnly value={link} aria-label="Einladungslink" onFocus={(e) => e.currentTarget.select()} />
      <span className="mb-settings-btns">
        <button
          type="button"
          className="b-btn"
          onClick={() => void navigator.clipboard.writeText(link).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1500)))}
        >
          {copied ? 'Kopiert' : 'Link kopieren'}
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
    </div>
  );
}
