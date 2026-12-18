/** Inhalt der Seite „Verbinden“ (nur in der App geladen): KI-Agenten, KI-Dienst und Programme. */
import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/ui/Icon';
import { McpPanel } from './McpPanel';
import { Anki, AssistantSwitch, Feeds, GithubSetup, ProviderSetup } from './settings';

function Card({ icon, title, hint, children }: { icon: IconName; title: string; hint: string; children: ReactNode }) {
  return (
    <div className="cx-card">
      <div className="cx-card-head">
        <span className="cx-card-icon">
          <Icon name={icon} />
        </span>
        <span className="cn-grow">
          <h3 className="cx-card-title">{title}</h3>
          <span className="cn-state">{hint}</span>
        </span>
      </div>
      {children}
    </div>
  );
}

export default function ConnectSections() {
  return (
    <>
      <section className="cx-section" aria-labelledby="cx-mcp">
        <h2 id="cx-mcp">KI-Agenten (MCP)</h2>
        <p className="cx-lead">Programme wie Claude, Codex oder Cursor suchen und lesen deine Notizen – nur die, die du freigibst.</p>
        <McpPanel />
      </section>

      <section className="cx-section" aria-labelledby="cx-ai">
        <h2 id="cx-ai">KI in Mitschrift</h2>
        <Card icon="sparkle" title="KI-Dienst" hint="Für den Assistenten und „Frage beantworten“ (⌥⌘↩). Die offene Notiz und passende Ausschnitte anderer Notizen gehen an den gewählten Dienst; mit Ollama bleibt alles auf dem Rechner.">
          <ProviderSetup />
        </Card>
        <Card icon="wand" title="Assistent (Beta)" hint="Ein Chat unten rechts im Dokument (⌥⌘A): Fragen zu Mitschrift, Lernen, Notizen erstellen und verbessern. Noch in Arbeit – Antworten können holpern.">
          <span className="cn-line">
            <span className="cn-grow">Unten rechts anzeigen</span>
            <label className="cx-switch">
              <AssistantSwitch />
            </label>
          </span>
        </Card>
      </section>

      <section className="cx-section" aria-labelledby="cx-apps">
        <h2 id="cx-apps">Programme und Dienste</h2>
        <div className="cx-grid">
          <Card icon="calendar" title="Kalender-Abos" hint="Termine aus Google, Apple, itslearning und anderen iCal-Kalendern, nur zum Lesen.">
            <Feeds />
          </Card>
          <Card icon="cards" title="Anki" hint="Karteikarten aus dem Assistenten (Menü „…“) an Anki übergeben. Anki muss mit dem Add-on AnkiConnect laufen.">
            <Anki />
          </Card>
          <Card icon="code" title="GitHub" hint="Status verlinkter Issues und Pull Requests, dazu deine offenen Aufgaben. Ein Token mit Leserechten genügt.">
            <GithubSetup />
          </Card>
        </div>
      </section>
    </>
  );
}
