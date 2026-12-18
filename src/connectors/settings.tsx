/** Bedienelemente für den Bereich „Konnektoren“ in den Einstellungen (nur in der App). */
import { useEffect, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { openExternal } from '@/platform/openExternal';
import { CLAUDE_MODELS, PROVIDERS, listModels } from './ai';
import { ankiVersion } from './anki';
import { setConfig, useConnectorConfig, type ProviderId } from './config';
import { githubLogin } from './github';
import { listFeeds, saveFeeds, syncFeeds } from './ical';
import { resetMcpToken, startMcp, stopMcp, type McpInfo } from './mcp';
import { getSecret, setSecret, type SecretName } from './secrets';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Status = { ok: boolean; text: string } | null;

/** Prüft eine Verbindung von selbst – beim Öffnen und wann immer sich `key` ändert. `null` als `key`: nichts zu prüfen. */
function useStatus(key: string | null, run: () => Promise<string>): Status {
  const [status, setStatus] = useState<Status>(null);
  useEffect(() => {
    if (key === null) return setStatus(null);
    let live = true;
    setStatus({ ok: true, text: 'Wird geprüft …' });
    run().then(
      (text) => live && setStatus({ ok: true, text }),
      (err) => live && setStatus({ ok: false, text: message(err) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `run` entsteht bei jedem Rendern neu, `key` bestimmt
  }, [key]);
  return status;
}

function State({ status }: { status: Status }) {
  return status ? (
    <span className={`cn-state${status.ok ? '' : ' is-error'}`} role="status">
      {status.text}
    </span>
  ) : null;
}

/** Schlüssel einfügen → wird gespeichert und sofort geprüft. Er wird nie wieder angezeigt. */
function SecretField({ name, placeholder, help, verify }: { name: SecretName; placeholder: string; help: string; verify: () => Promise<string> }) {
  const [stored, setStored] = useState<boolean | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    getSecret(name).then((v) => setStored(!!v), (err) => setError(message(err)));
  }, [name]);
  const status = useStatus(stored ? name : null, verify);
  const save = (next: string) =>
    setSecret(name, next).then(
      () => {
        setStored(!!next);
        setValue('');
        setError('');
      },
      (err) => setError(message(err)),
    );
  if (error) return <State status={{ ok: false, text: error }} />;
  if (stored === null) return null;
  return stored ? (
    <span className="cn-line">
      <span className="cn-grow">
        <State status={status} />
      </span>
      <button type="button" className="b-btn" onClick={() => void save('')}>Trennen</button>
    </span>
  ) : (
    <form
      className="cn-line"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) void save(value.trim());
      }}
    >
      <input className="cn-input" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} aria-label={placeholder} autoComplete="off" />
      <button type="submit" className="b-btn" disabled={!value.trim()}>Verbinden</button>
      <button type="button" className="b-btn" onClick={() => void openExternal(help)}>Schlüssel holen</button>
    </form>
  );
}

function Snippet({ title, code }: { title: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="cn-snippet">
      <span>
        {title}
        <button type="button" className="b-btn" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>
          {copied ? 'Kopiert' : 'Kopieren'}
        </button>
      </span>
      <pre>{code}</pre>
    </div>
  );
}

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

function McpSetup() {
  const { mcpEnabled, mcpWrite } = useConnectorConfig();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, Status>>({});
  const [error, setError] = useState('');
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

  return (
    <div className="cn-block">
      <ul className="cn-list">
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
      </ul>
      <label className="cn-line">
        <input type="checkbox" role="switch" checked={mcpEnabled} onChange={(e) => setConfig({ mcpEnabled: e.target.checked })} />
        Zugriff aktiv (solange Mitschrift läuft)
      </label>
      <label className="cn-line">
        <input type="checkbox" role="switch" checked={mcpWrite} onChange={(e) => setConfig({ mcpWrite: e.target.checked })} />
        Agenten dürfen Notizen anlegen und ergänzen
      </label>
      {error && <State status={{ ok: false, text: error }} />}
      {info && (
        <details>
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
  );
}

function ProviderSetup() {
  const config = useConnectorConfig();
  const { provider } = config;
  const [models, setModels] = useState<string[]>([]);
  const [url, setUrl] = useState(config.ollamaUrl);
  const model = config.models[provider];
  const setModel = (next: string) => setConfig({ models: { ...config.models, [provider]: next } });
  const claudeLabel = (id: string) => CLAUDE_MODELS.find((m) => m.id === id)?.label ?? id;
  const options = provider === 'anthropic' ? CLAUDE_MODELS.map((m) => m.id) : [...new Set([model, ...models].filter(Boolean))];

  async function load() {
    const found = await listModels(provider);
    setModels(found);
    if (!model && found[0]) setModel(found[0]);
    if (!found.length) throw new Error('Verbunden, aber noch kein Modell geladen (ollama pull …).');
    return 'Verbunden';
  }
  // Ollama braucht keinen Schlüssel: einfach nachsehen, ob es läuft.
  const ollama = useStatus(provider === 'ollama' ? config.ollamaUrl : null, load);

  return (
    <div className="cn-block">
      <div className="mb-seg" role="radiogroup" aria-label="KI-Dienst">
        {(Object.keys(PROVIDERS) as ProviderId[]).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={provider === id} onClick={() => { setModels([]); setConfig({ provider: id }); }}>
            {PROVIDERS[id]}
          </button>
        ))}
      </div>
      {provider === 'ollama' ? (
        <>
          <input className="cn-input" value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => setConfig({ ollamaUrl: url.trim() })} onKeyDown={(e) => e.key === 'Enter' && setConfig({ ollamaUrl: url.trim() })} aria-label="Adresse von Ollama" />
          <State status={ollama} />
        </>
      ) : (
        <SecretField
          key={provider}
          name={provider}
          placeholder="API-Schlüssel einfügen"
          help={provider === 'anthropic' ? 'https://platform.claude.com/settings/keys' : 'https://platform.openai.com/api-keys'}
          verify={load}
        />
      )}
      <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Modell">
        {!model && <option value="">Modell wählen …</option>}
        {options.map((id) => (
          <option key={id} value={id}>{claudeLabel(id)}</option>
        ))}
      </select>
    </div>
  );
}

function Anki() {
  const [attempt, setAttempt] = useState(0);
  const status = useStatus(String(attempt), () => ankiVersion().then(() => 'Verbunden'));
  return (
    <span className="cn-line">
      <span className="cn-grow">
        <State status={status} />
      </span>
      {status && !status.ok && <button type="button" className="b-btn" onClick={() => setAttempt(attempt + 1)}>Erneut prüfen</button>}
    </span>
  );
}

function Feeds() {
  const [feeds, setFeeds] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [state, setState] = useState('');
  useEffect(() => void listFeeds().then(setFeeds), []);
  const save = (next: string[]) => {
    setFeeds(next);
    setState('Wird abgerufen …');
    saveFeeds(next).then(() => setState(next.length ? 'Abonniert – die Termine stehen im Kalender.' : ''), (err) => setState(message(err)));
  };
  return (
    <div className="cn-block">
      {feeds.map((f) => (
        <span key={f} className="cn-line">
          <span className="cn-url">{new URL(f.replace(/^webcals?:/i, 'https:')).hostname}</span>
          <button type="button" className="b-btn" onClick={() => save(feeds.filter((x) => x !== f))}>Entfernen</button>
        </span>
      ))}
      <form
        className="cn-line"
        onSubmit={(e) => {
          e.preventDefault();
          const next = url.trim();
          if (!/^(https|webcals?):\/\/\S+$/i.test(next)) return setState('Die Adresse muss mit https:// oder webcal:// beginnen.');
          setUrl('');
          save([...new Set([...feeds, next])]);
        }}
      >
        <input className="cn-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="iCal-Adresse (webcal:// oder https://)" aria-label="iCal-Adresse" />
        <button type="submit" className="b-btn" disabled={!url.trim()}>Hinzufügen</button>
      </form>
      {state && <span className="cn-state" role="status">{state}</span>}
      {feeds.length > 0 && (
        <button type="button" className="b-btn" onClick={() => { setState('Wird abgerufen …'); syncFeeds().then((n) => setState(`${n} Termine`), (err) => setState(message(err))); }}>
          Jetzt abrufen
        </button>
      )}
    </div>
  );
}

function AssistantSwitch() {
  const { assistant } = useConnectorConfig();
  return <input type="checkbox" role="switch" aria-label="Assistent (Beta)" checked={assistant} onChange={(e) => setConfig({ assistant: e.target.checked })} />;
}

export interface ConnectorEntry {
  group: string;
  title: string;
  hint: string;
  keywords: string;
  control: ReactNode;
}

export const connectorEntries: ConnectorEntry[] = [
  { group: 'KI-Agenten', title: 'Agenten greifen auf deine Notizen zu', hint: 'Ein Klick richtet das Programm ein. Es kann dann Notizen suchen und lesen – schreiben nur, wenn du es erlaubst.', keywords: 'mcp claude codex cursor agent', control: <McpSetup /> },
  {
    group: 'KI in Mitschrift',
    title: 'Assistent (Beta)',
    hint: 'Ein Chat unten rechts im Dokument (⌥⌘A): Fragen zu Mitschrift, Lernen, Notizen erstellen und verbessern. Noch in Arbeit – Antworten können holpern.',
    keywords: 'assistent beta chat hilfezentrum lernen schreiben ki',
    control: <AssistantSwitch />,
  },
  { group: 'KI in Mitschrift', title: 'KI-Dienst', hint: 'Für den Assistenten und „Frage beantworten“ (⌥⌘↩). Die offene Notiz und passende Ausschnitte anderer Notizen gehen dabei an den gewählten Dienst; mit Ollama bleibt alles auf dem Rechner.', keywords: 'claude anthropic openai chatgpt ollama modell api schlüssel', control: <ProviderSetup /> },
  { group: 'Programme', title: 'Kalender-Abos', hint: 'Termine aus Google, Apple, itslearning und anderen iCal-Kalendern, nur zum Lesen.', keywords: 'ical webcal google apple itslearning termine', control: <Feeds /> },
  { group: 'Programme', title: 'Anki', hint: 'Karteikarten im Assistenten (Menü „…“) an Anki übergeben. Anki muss laufen und das Add-on AnkiConnect haben.', keywords: 'karten ankiconnect', control: <Anki /> },
  {
    group: 'Programme',
    title: 'GitHub',
    hint: 'Zeigt den Status verlinkter Issues und Pull Requests und holt deine offenen Aufgaben. Ein Token mit Leserechten genügt.',
    keywords: 'issues pull request token',
    control: (
      <div className="cn-block">
        <SecretField name="github" placeholder="Token einfügen" help="https://github.com/settings/personal-access-tokens/new" verify={async () => `Angemeldet als ${await githubLogin()}`} />
      </div>
    ),
  },
];
