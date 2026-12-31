/** Bereich „KI-Agenten“ auf der Seite „Verbinden“: Zugriff, Freigabe, Rechte und die Programme, die zugreifen. */
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { invoke } from '@tauri-apps/api/core';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { useTags } from '@/hooks/useTags';
import { useCurrentVault } from '@/app/VaultSwitcher';
import { setConfig, useConnectorConfig } from './config';
import { resetMcpToken, startMcp, stopMcp, type McpInfo } from './mcp';
import { sharedIds, visibleCount, withShared } from './scope';
import { ScopeDialog } from './ScopeDialog';
import { message, Snippet, State, type Status } from './settings';

interface Agent {
  id: string;
  label: string;
  state: 'missing' | 'available' | 'connected' | 'outdated';
}

const AGENT_STATE: Record<Agent['state'], string> = {
  missing: 'Nicht installiert',
  available: 'Nicht verbunden',
  connected: 'Verbunden',
  outdated: 'Zeigt auf eine andere Mitschrift-Installation',
};

export function McpPanel() {
  const { mcpEnabled, mcpWrite, mcpScope } = useConnectorConfig();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, Status>>({});
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<'choose' | 'pick' | null>(null);
  const all = useNotes();
  const tags = useTags();
  const current = useCurrentVault();
  const vault = current.key;
  const byId = useMemo(() => new Map((all ?? []).map((n) => [n.id, n])), [all]);
  const shared = sharedIds(mcpScope, vault).filter((id) => byId.has(id));
  const total = all && tags ? visibleCount(all, tags, mcpScope, vault) : null;

  const refresh = () => invoke<Agent[]>('agent_list').then(setAgents, (err) => setError(message(err)));
  useEffect(() => void refresh(), []);
  useEffect(() => {
    if (mcpEnabled) startMcp().then(setInfo, (err) => setError(message(err)));
    else {
      setInfo(null);
      void stopMcp().catch(() => undefined);
    }
  }, [mcpEnabled]);

  /** Ein Klick: Zugriff einschalten und das Programm einrichten. */
  async function set(agent: Agent, connect: boolean) {
    setBusy(agent.id);
    setNotes((n) => ({ ...n, [agent.id]: null }));
    try {
      if (connect) {
        await startMcp();
        setConfig({ mcpEnabled: true });
      }
      await invoke('agent_set', { id: agent.id, connect });
      if (connect) setNotes((n) => ({ ...n, [agent.id]: { ok: true, text: `Verbunden – ${agent.label} einmal neu starten.` } }));
    } catch (err) {
      setNotes((n) => ({ ...n, [agent.id]: { ok: false, text: message(err) } }));
    }
    await refresh();
    setBusy(null);
  }

  const unshare = (id: string) => setConfig({ mcpScope: withShared(mcpScope, vault, shared.filter((x) => x !== id)) });
  const scopeLabel =
    mcpScope.mode === 'all'
      ? 'Alle Dokumente'
      : shared.length === 0 && mcpScope.daily
        ? 'Tagesnotizen und Aufgaben'
        : shared.length === 0
          ? 'Nichts freigegeben'
          : `${shared.length} ${shared.length === 1 ? 'Dokument' : 'Dokumente'}${mcpScope.daily ? ' und Tagesnotizen' : ''}`;

  return (
    <div className="cx-stack">
      {!mcpEnabled ? (
        <button type="button" className="cx-card cx-empty" onClick={() => setDialog('choose')}>
          <span className="cx-empty-title">
            <Icon name="plus" /> Erste MCP-Verbindung einrichten
          </span>
          <span className="cx-empty-text">Damit KI-Agenten wie Claude, Codex oder Cursor auf deine Dokumente zugreifen können.</span>
        </button>
      ) : (
        <div className="cx-card">
          <div className="cx-row">
            <span className="cx-pulse" aria-hidden="true" />
            <span className="cn-grow">
              <strong>Zugriff aktiv</strong>
              <span className="cn-state">Solange Mitschrift läuft · Vault „{current.name}“</span>
            </span>
            <label className="cx-switch">
              <input type="checkbox" role="switch" checked={mcpEnabled} onChange={(e) => setConfig({ mcpEnabled: e.target.checked })} aria-label="Zugriff aktiv" />
            </label>
          </div>

          <div className="cx-divider" />

          <div className="cx-row">
            <Icon name={mcpScope.mode === 'all' ? 'layoutGrid' : 'lock'} className="cx-row-icon" />
            <span className="cn-grow">
              <strong>Freigegeben: {scopeLabel}</strong>
              <span className="cn-state">
                {mcpScope.mode === 'all' ? 'Agenten sehen jedes Dokument in diesem Vault.' : total === null ? '' : `Agenten sehen ${total} ${total === 1 ? 'Dokument' : 'Dokumente'} (mit Unterseiten).`}
              </span>
            </span>
            <button type="button" className="b-btn" onClick={() => setDialog('choose')}>Ändern</button>
          </div>
          {mcpScope.mode === 'selected' && (
            <ul className="cx-shared">
              {mcpScope.daily && (
                <li>
                  <Icon name="sun" />
                  <span className="cx-shared-title">Tagesnotizen</span>
                  <button type="button" className="cx-x" aria-label="Tagesnotizen nicht mehr freigeben" onClick={() => setConfig({ mcpScope: { ...mcpScope, daily: false } })}>
                    <Icon name="x" />
                  </button>
                </li>
              )}
              {shared.map((id) => (
                <li key={id}>
                  <Icon name="file" />
                  <span className="cx-shared-title">{byId.get(id)?.title || 'Ohne Titel'}</span>
                  <button type="button" className="cx-x" aria-label={`„${byId.get(id)?.title || 'Ohne Titel'}“ nicht mehr freigeben`} onClick={() => unshare(id)}>
                    <Icon name="x" />
                  </button>
                </li>
              ))}
              <li>
                <button type="button" className="cx-add" onClick={() => setDialog('pick')}>
                  <Icon name="plus" /> Dokumente hinzufügen …
                </button>
              </li>
            </ul>
          )}

          <div className="cx-divider" />

          <label className="cx-row">
            <Icon name="pencil" className="cx-row-icon" />
            <span className="cn-grow">
              <strong>Schreiben erlauben</strong>
              <span className="cn-state">Agenten dürfen Notizen anlegen sowie freigegebene Notizen ergänzen und ändern. Ohne das nur lesen.</span>
            </span>
            <span className="cx-switch">
              <input type="checkbox" role="switch" checked={mcpWrite} onChange={(e) => setConfig({ mcpWrite: e.target.checked })} aria-label="Schreiben erlauben" />
            </span>
          </label>
        </div>
      )}

      <div className="cx-card">
        <h3 className="cx-card-title">Programme</h3>
        <ul className="cx-agents">
          {agents.map((a) => (
            <li key={a.id}>
              <span className={`cn-dot is-${a.state}`} aria-hidden="true" />
              <span className="cn-grow">
                <span>{a.label}</span>
                <State status={notes[a.id] ?? { ok: true, text: AGENT_STATE[a.state] }} />
              </span>
              {a.state === 'outdated' && (
                <button type="button" className="b-btn" disabled={!!busy} onClick={() => void set(a, true)}>Neu verbinden</button>
              )}
              {a.state === 'available' && (
                <button type="button" className="b-btn" disabled={!!busy} onClick={() => void set(a, true)} aria-label={`${a.label} verbinden`}>
                  {busy === a.id ? 'Verbindet …' : 'Verbinden'}
                </button>
              )}
              {(a.state === 'connected' || a.state === 'outdated') && (
                <button type="button" className="b-btn" disabled={!!busy} onClick={() => void set(a, false)} aria-label={`${a.label} trennen`}>Trennen</button>
              )}
            </li>
          ))}
          {agents.length === 0 && !error && <li className="cn-state">Suche nach Programmen …</li>}
        </ul>
        {error && <State status={{ ok: false, text: error }} />}
        {info && (
          <details className="cx-details">
            <summary>Anderes Programm von Hand einrichten</summary>
            <Snippet title="MCP-Konfiguration" code={JSON.stringify({ mcpServers: { mitschrift: { command: info.command, args: ['--mcp'] } } }, null, 2)} />
            <Snippet title="Per HTTP" code={`${info.url}\nAuthorization: Bearer ${info.token}`} />
            <p className="cn-state">Die ChatGPT-App kann nur Server aus dem Internet verbinden und erreicht Mitschrift deshalb nicht.</p>
            <button type="button" className="b-btn" onClick={() => void resetMcpToken().then(setInfo, (err) => setError(message(err)))}>
              HTTP-Schlüssel neu erzeugen
            </button>
          </details>
        )}
      </div>

      <AnimatePresence>
        {dialog && <ScopeDialog step={dialog} onClose={() => setDialog(null)} onDone={() => setConfig({ mcpEnabled: true })} />}
      </AnimatePresence>
    </div>
  );
}
