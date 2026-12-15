import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/Icon';
import { DialogHost } from '@/ui/Dialog';
import { ContextMenuHost } from '@/ui/contextMenu';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { version as APP_VERSION } from '../../package.json';
import {
  createVault,
  openFolderAsVault,
  openVault,
  pickVaultParent,
  setVaultManagerOpen,
  switchToBuiltinStorage,
  useVaultState,
  vaultName,
} from '@/storage/vault';
import { forgetVault, useVaultList } from '@/storage/vault/vaultList';
import { askMigration } from './vaultPrompts';
import '@/styles/vaults.css';

/** Pfad hübsch: Home-Ordner als „~“, iCloud als „iCloud Drive“. */
function useHome() {
  const [home, setHome] = useState('');
  useEffect(() => {
    void import('@tauri-apps/api/path')
      .then((p) => p.homeDir())
      .then((h) => setHome(h.replace(/[\\/]+$/, '')))
      .catch(() => undefined);
  }, []);
  return (path: string) => {
    // iCloud Drive liegt technisch unter Library/Mobile Documents – im Finder heißt es schlicht „iCloud Drive“.
    const icloud = path.replace(/^.*\/Library\/Mobile Documents\/com~apple~CloudDocs/, 'iCloud Drive');
    if (icloud !== path) return icloud;
    return home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
  };
}

const parentOf = (path: string) => path.replace(/[\\/][^\\/]+[\\/]?$/, '') || path;

/**
 * Vault-Verwaltung der App, angelehnt an Obsidian: links die bekannten Vaults, rechts Erstellen/Öffnen.
 * `startup`: erster Start ohne Vault (oder Vault nicht erreichbar) – ganzes Fenster.
 * `overlay`: aus der laufenden App über „Vaults verwalten …“ – schließbar.
 */
export function VaultManager({ mode }: { mode: 'startup' | 'overlay' }) {
  const state = useVaultState();
  const vaults = useVaultList();
  const pretty = useHome();
  const [view, setView] = useState<'home' | 'create'>('home');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(state.kind === 'error' ? `„${state.name}“ lässt sich nicht öffnen. ${state.message}` : null);
  const ref = useRef<HTMLDivElement>(null);
  const current = state.kind === 'folder' || state.kind === 'error' ? state.path : undefined;
  const close = mode === 'overlay' ? () => setVaultManagerOpen(false) : undefined;

  useFocusTrap(ref, mode === 'overlay');
  useEffect(() => {
    if (!close) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  async function run(job: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function rowMenu(path: string, e: React.MouseEvent) {
    e.stopPropagation();
    const { Menu } = await import('@tauri-apps/api/menu');
    const { LogicalPosition } = await import('@tauri-apps/api/dpi');
    const menu = await Menu.new({
      items: [
        { text: 'Öffnen', enabled: path !== current, action: () => void run(() => openVault(path, askMigration)) },
        { item: 'Separator' },
        { text: 'Aus Liste entfernen', enabled: path !== current, action: () => forgetVault(path) },
      ],
    });
    await menu.popup(new LogicalPosition(e.clientX, e.clientY));
  }

  return (
    <div className={`vm vm-${mode}`} ref={ref} role={mode === 'overlay' ? 'dialog' : undefined} aria-modal={mode === 'overlay' || undefined} aria-label="Vaults">
      <aside className="vm-list" aria-label="Deine Vaults">
        {vaults.length === 0 && <p className="vm-empty">Noch keine Vaults. Erstelle rechts einen neuen oder öffne einen Ordner.</p>}
        <ul>
          {vaults.map((v) => (
            <li key={v.path}>
              <button
                type="button"
                className="vm-vault"
                aria-current={v.path === current ? 'true' : undefined}
                disabled={busy}
                onClick={() => (v.path === current ? close?.() : void run(() => openVault(v.path, askMigration)))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  void rowMenu(v.path, e);
                }}
              >
                <span className="vm-vault-name">{vaultName(v.path)}</span>
                <span className="vm-vault-path">{pretty(parentOf(v.path))}</span>
              </button>
              <button type="button" className="vm-more" aria-label={`Optionen für ${vaultName(v.path)}`} onClick={(e) => void rowMenu(v.path, e)}>
                <Icon name="more" />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <main className="vm-main">
        {close && (
          <button type="button" className="vm-close" onClick={close} aria-label="Schließen">
            <Icon name="x" />
          </button>
        )}
        <div className="vm-brand">
          <span className="mb-about-logo vm-logo" aria-hidden="true" />
          <h1>Mitschrift</h1>
          <p>Version {APP_VERSION}</p>
        </div>

        {error && (
          <p className="vm-error" role="alert">
            {error}
          </p>
        )}

        {view === 'home' ? (
          <div className="vm-card">
            <Row title="Neuen Vault erstellen" text="Lege einen neuen Ordner für deine Notizen an.">
              <button type="button" className="b-btn b-btn-primary" onClick={() => setView('create')} disabled={busy} autoFocus={mode === 'startup'}>
                Erstellen
              </button>
            </Row>
            <Row title="Ordner als Vault öffnen" text="Wähle einen vorhandenen Ordner – zum Beispiel einen, den du schon mit Mitschrift nutzt.">
              <button type="button" className="b-btn" onClick={() => void run(() => openFolderAsVault(askMigration))} disabled={busy}>
                Öffnen
              </button>
            </Row>
            {state.kind !== 'browser' && (
              <Row title="Ohne Ordner arbeiten" text="Die Notizen liegen im App-Speicher statt in Dateien. Später jederzeit umstellbar.">
                <button type="button" className="b-btn" onClick={() => void run(switchToBuiltinStorage)} disabled={busy}>
                  App-Speicher
                </button>
              </Row>
            )}
          </div>
        ) : (
          <CreateVault busy={busy} pretty={pretty} onBack={() => setView('home')} onCreate={(parent, name) => run(() => createVault(parent, name, askMigration))} />
        )}
      </main>
      {mode === 'startup' && (
        <>
          <DialogHost />
          <ContextMenuHost />
        </>
      )}
    </div>
  );
}

function Row({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div className="vm-row">
      <div>
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      {children}
    </div>
  );
}

function CreateVault({
  busy,
  pretty,
  onBack,
  onCreate,
}: {
  busy: boolean;
  pretty: (p: string) => string;
  onBack: () => void;
  onCreate: (parent: string, name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [parent, setParent] = useState<string | null>(null);

  // Vorschlag für den Ort: der Dokumente-Ordner.
  useEffect(() => {
    void import('@tauri-apps/api/path')
      .then((p) => p.documentDir())
      .then((d) => setParent((cur) => cur ?? d))
      .catch(() => undefined);
  }, []);

  const ready = !!name.trim() && !!parent && !busy;

  return (
    <form
      className="vm-card"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void onCreate(parent!, name);
      }}
    >
      <div className="vm-create-head">
        <button type="button" className="vm-back" onClick={onBack} aria-label="Zurück">
          <Icon name="arrowLeft" />
        </button>
        <h2>Neuen Vault erstellen</h2>
      </div>
      <div className="vm-row">
        <div>
          <h2>Name</h2>
          <p>So heißt der neue Ordner.</p>
        </div>
        <input className="vm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="z. B. Schule" autoFocus aria-label="Name des Vaults" />
      </div>
      <div className="vm-row">
        <div>
          <h2>Ort</h2>
          <p className="vm-path">{parent ? pretty(parent) : 'Noch kein Ort gewählt'}</p>
        </div>
        <button
          type="button"
          className="b-btn"
          disabled={busy}
          onClick={() =>
            void pickVaultParent().then((p) => {
              if (p) setParent(p);
            })
          }
        >
          Durchsuchen
        </button>
      </div>
      <div className="vm-actions">
        <button type="submit" className="b-btn b-btn-primary" disabled={!ready}>
          Erstellen
        </button>
      </div>
    </form>
  );
}
