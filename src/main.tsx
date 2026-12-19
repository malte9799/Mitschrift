import React from 'react';
import ReactDOM from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { Navigate, RouterProvider, createBrowserRouter } from 'react-router-dom';
import { AppLayout } from './app/AppLayout';
import { HomePage } from './app/HomePage';
import { NotePage } from './app/NotePage';
import { TasksPage } from './app/TasksPage';
import { SettingsPage } from './app/SettingsPage';
import { GraphPage } from './app/GraphPage';
import { ShowcasePage } from './app/ShowcasePage';
import { HandbuchPage } from './app/HandbuchPage';
import { GlossaryPage } from './app/GlossaryPage';
import { CalendarPage } from './app/CalendarPage';
import { LearnPage } from './app/LearnPage';
import ConnectPage from './app/ConnectPage';
import { requestPersistence } from './storage/persist';
import { initPwaUpdates } from './app/pwaUpdate';
import { initAppUpdates } from './app/appUpdate';
import { isTauri } from './platform';
import { initStorage } from './storage/vault';
import { currentUser, openLogin } from './account';
import { startSharing } from './sync/sharing';
import { startSync, getSyncConfig, loadVaultLink, parseLink, setPendingJoin } from './sync';
import { VaultGate } from './app/VaultGate';
import { VaultManager } from './app/VaultManager';
import { ErrorPage } from './app/ErrorPage';
import { migrateLegacyMarker } from './account/sessionGate';
import { cleanupLegacyBeta } from './sync/legacyBeta';
import { AppLoginPage } from './app/AppLoginPage';
import { PairPage } from './app/PairPage';
import { ImpressumPage } from './legal/ImpressumPage';
import { DatenschutzPage } from './legal/DatenschutzPage';
import { SharePage } from './app/SharePage';
import { SharedListPage, SharedViewPage } from './app/SharedPages';
import { parseSharePath } from './sync/share';
// Schriften selbst ausliefern (keine Anfragen an Google) – nur die genutzten Gewichte, nur lateinische Zeichen.
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-500.css';
import '@fontsource/instrument-sans/latin-600.css';
import '@fontsource/instrument-sans/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/editor.css';
import './styles/blocks.css';
import './styles/handbuch.css';
import './styles/codeWorkspace.css';
import './styles/codeThemes.css';
import './styles/menubar.css';
import './styles/tools.css';
import './styles/images.css';
import './styles/connectors.css';
import './styles/connect.css';
import './styles/shell.css';
import './styles/settings.css';
import './styles/presentation.css';
import './styles/workspace.css';
import './styles/presentation-editor.css';
import './styles/ink-editor.css';
import './styles/ink-block.css';
import './styles/presentation-play.css';
import './styles/presentation-block.css';
import { confirmDialog } from './ui/Dialog';

// Vor allem anderen: Reste des früheren Sync-Schalters aufräumen (`?beta=sync` in alten Links, gespeicherter Schalter).
migrateLegacyMarker();
cleanupLegacyBeta();
// Link-Freigabe (/s/<id>): eigene Seite für Besucher ohne Konto, ohne lokalen Speicher und ohne Referrer.
let shareId = parseSharePath(location.pathname);
// Ohne Schlüssel im Link (Einladung per Konto): in die App, dort kommt der Schlüssel aus dem Konto.
if (shareId && !location.hash) {
  location.replace(`${import.meta.env.BASE_URL}geteilt/${shareId}`);
  shareId = null;
}
if (shareId) {
  const meta = document.createElement('meta');
  meta.name = 'referrer';
  meta.content = 'no-referrer';
  document.head.appendChild(meta);
} else void requestPersistence();
if (isTauri) document.documentElement.classList.add('is-app');
if (isTauri && /Mac/.test(navigator.platform)) document.documentElement.classList.add('is-mac-app');
// In der App liegt alles schon lokal; Updates kommen dort mit der App selbst, kein Service Worker.
if (import.meta.env.PROD && !isTauri) initPwaUpdates();
// Desktop-App: nach neuen Versionen suchen (Hinweis + Aktualisieren per Klick).
if (import.meta.env.PROD && isTauri) initAppUpdates();

const router = createBrowserRouter(
  [
    {
      element: <AppLayout />,
      // Stürzt das Gerüst selbst ab: Fehlerseite über den ganzen Schirm.
      errorElement: <ErrorPage />,
      children: [
        {
          // Stürzt eine Seite ab: Fehlerseite im Inhaltsbereich, Menü- und Seitenleiste bleiben benutzbar.
          errorElement: <ErrorPage />,
          children: [
            { path: '/', element: <HomePage /> },
            { path: '/n/:id', element: <NotePage /> },
            { path: '/graph', element: <GraphPage /> },
            { path: '/aufgaben', element: <TasksPage /> },
            { path: '/einstellungen', element: <SettingsPage /> },
            { path: '/einstellungen/:section', element: <SettingsPage /> },
            { path: '/showcase', element: <ShowcasePage /> },
            { path: '/handbuch', element: <HandbuchPage /> },
            { path: '/handbuch/:key', element: <HandbuchPage /> },
            { path: '/glossar', element: <GlossaryPage /> },
            { path: '/kalender', element: <CalendarPage /> },
            { path: '/lernen', element: <LearnPage /> },
            { path: '/verbinden', element: <ConnectPage /> },
            // Die Konnektoren lagen früher in den Einstellungen.
            { path: '/einstellungen/konnektoren', element: <Navigate to="/verbinden" replace /> },
            // Dateien und Papierkorb liegen in den Einstellungen (Vault); alte Adressen führen dorthin.
            { path: '/dateien', element: <Navigate to="/einstellungen/dateien" replace /> },
            { path: '/papierkorb', element: <Navigate to="/einstellungen/papierkorb" replace /> },
            // Mit meinem Konto geteilt (eingeladen): Liste und Ansicht in der App.
            { path: '/geteilt', element: <SharedListPage /> },
            { path: '/geteilt/:id', element: <SharedViewPage /> },
            // Rechtstexte: öffentlich.
            { path: '/impressum', element: <ImpressumPage /> },
            { path: '/datenschutz', element: <DatenschutzPage /> },
            { path: '/koppeln', element: <PairPage /> },
            // Anmeldung der Desktop-App über den Browser.
            { path: '/app-login', element: <AppLoginPage /> },
            { path: '*', element: <ErrorPage /> },
          ],
        },
      ],
    },
  ],
  // BASE_URL folgt dem Vite-`base` (eigene Domain: /).
  { basename: import.meta.env.BASE_URL },
);

const root = ReactDOM.createRoot(document.getElementById('root')!);
const renderApp = () =>
  root.render(
    <React.StrictMode>
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
      </MotionConfig>
    </React.StrictMode>,
  );

// Erst klären, wo die Notizen liegen (Browser-Speicher oder gewählter Ordner), dann die App zeigen.
/** `#sync=<Bereich>.<Einladung>.<Einladungs-Geheimnis>` im Link (ohne Bereichs-Schlüssel): Beitritt anbieten, nach der Anmeldung geht es weiter (AccountHost). */
function offerJoinFromHash(kind: string) {
  const c = location.hash.startsWith('#sync=') ? parseLink(location.hash) : null;
  if (!c) return;
  history.replaceState(null, '', location.pathname + location.search);
  if ((kind !== 'browser' && kind !== 'folder') || getSyncConfig()?.spaceId === c.spaceId) return;
  void confirmDialog('Diesem Mitschrift-Sync-Bereich beitreten? Deine Notizen werden danach mit den anderen Geräten abgeglichen.', { confirmLabel: 'Beitreten' }).then((ok) => {
    if (!ok) return;
    setPendingJoin(c);
    void currentUser().then((u) => u || openLogin('Melde dich an, um dem Bereich beizutreten.'), () => openLogin('Melde dich an, um dem Bereich beizutreten.'));
  });
}

// Besucher einer Link-Freigabe brauchen weder Speicher noch Sync noch die App-Oberfläche.
if (shareId) {
  root.render(
    <React.StrictMode>
      <SharePage shareId={shareId} />
    </React.StrictMode>,
  );
} else
  initStorage()
  .then(async (state) => {
    // Sync ist eine Option je Vault: erst klären, ob der offene Vault verknüpft ist (Marker im Ordner bzw. Zuordnung des App-Speichers).
    await loadVaultLink();
    offerJoinFromHash(state.kind);
    void startSync();
    await startSharing().catch(() => undefined);
    // App: kein Vault gewählt oder nicht erreichbar → Vault-Verwaltung als Startbildschirm (wie Obsidian).
    if (state.kind === 'picker' || (isTauri && state.kind === 'error')) root.render(<VaultManager mode="startup" />);
    else if (state.kind === 'needs-permission' || state.kind === 'error') root.render(<VaultGate onReady={() => void loadVaultLink().then(() => (void startSync(), renderApp()))} />);
    else renderApp();
  })
  .catch((err: unknown) => {
    // Speicher ließ sich gar nicht öffnen – trotzdem etwas zeigen statt eines weißen Schirms.
    console.error('Mitschrift: Speicher konnte nicht geöffnet werden', err);
    root.render(
      <div className="vault-gate" role="alert">
        <div className="vault-gate-card">
          <span className="mb-about-logo" aria-hidden="true" />
          <h1>Speicher nicht verfügbar</h1>
          <p>
            Mitschrift konnte den Speicher nicht öffnen. Das passiert z. B. in einem privaten Fenster oder wenn der Browser die
            Website-Daten blockiert.
          </p>
          <div className="vault-gate-actions">
            <button type="button" className="b-btn b-btn-primary" onClick={() => window.location.reload()} autoFocus>
              Neu laden
            </button>
          </div>
        </div>
      </div>,
    );
  });
