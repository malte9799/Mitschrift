import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/Icon';
import { DialogHost, confirmDialog } from '@/ui/Dialog';
import { ContextMenuHost, showContextMenu, type CtxEntry } from '@/ui/contextMenu';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { version as APP_VERSION } from '../../package.json';
import { isTauri } from '@/platform';
import { openLogin, openKeyDialog, useKeyState, useSession } from '@/account';
import {
  createVault,
  folderSupported,
  openAppVault,
  openCloudInFolder,
  openFolderAsVault,
  openVault,
  pickVaultParent,
  setVaultManagerOpen,
  switchToBuiltinStorage,
  useVaultState,
  vaultName,
} from '@/storage/vault';
import { activeAppVaultId, createAppVault, useAppVaults, DEFAULT_APP_VAULT } from '@/storage/appVaults';
import { forgetVault, useVaultList } from '@/storage/vault/vaultList';
import { betaEnabled } from '@/sync/beta';
import {
  currentLinkTarget,
  dismissGoneNotice,
  folderLinkFor,
  listCloudVaults,
  openCloudInAppStorage,
  pendingChangesOfAppVault,
  removeAppVaultAndLink,
  renameVault,
  useGoneNotices,
  useLinkError,
  useLinkVersion,
  useSyncConfig,
} from '@/sync';
import { appVaultSpace } from '@/sync/vaultLink';
import type { CloudVault } from '@/sync/cloudVaults';
import type { LinkTarget } from '@/sync/vaultLink';
import { CloudBadge, CloudStatusText, useCloudBadge } from './CloudBadge';
import { useVaultSyncActions } from './vaultSyncActions';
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

/** Eine Zeile der Vault-Liste: App-Speicher-Vault (`app`) oder Ordner (`folder`, in der App mit Pfad). */
interface VaultRow {
  key: string;
  kind: 'app' | 'folder';
  name: string;
  sub: string;
  current: boolean;
  /** Sync-Bereich dieses Vaults (Cloud-Symbol); `null` ohne Sync. */
  spaceId: string | null;
  /** Nur Ordner in der App: der Pfad. */
  path?: string;
  /** Nur App-Speicher: ID. */
  appId?: string;
}

/**
 * Vault-Verwaltung, angelehnt an Obsidian: links die bekannten Vaults (Ordner und App-Speicher, synchronisierte mit Cloud-Symbol),
 * rechts Erstellen/Öffnen und „In der Cloud“ (Vaults deines Kontos, die hier noch fehlen).
 * `startup`: erster Start ohne Vault (oder Vault nicht erreichbar) – ganzes Fenster.
 * `overlay`: aus der laufenden App über „Vaults verwalten …“ – schließbar.
 * `settings`: eingebettet in Einstellungen → Vault → Alle Vaults (ohne Marke und Schließen).
 */
export function VaultManager({ mode }: { mode: 'startup' | 'overlay' | 'settings' }) {
  const state = useVaultState();
  const vaults = useVaultList();
  const appVaults = useAppVaults();
  const link = useSyncConfig();
  useLinkVersion(); // Cloud-Symbole der nicht offenen Vaults nachziehen, wenn sich eine Verknüpfung ändert
  const gone = useGoneNotices();
  const linkError = useLinkError();
  const badge = useCloudBadge();
  const pretty = useHome();
  const sync = useVaultSyncActions();
  const [view, setView] = useState<'home' | 'create'>('home');
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(state.kind === 'error' ? `„${state.name}“ lässt sich nicht öffnen. ${state.message}` : null);
  const ref = useRef<HTMLDivElement>(null);
  const current = state.kind === 'folder' || state.kind === 'error' ? state.path : undefined;
  const close = mode === 'overlay' ? () => setVaultManagerOpen(false) : undefined;
  const syncOn = betaEnabled();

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

  // Liste: App-Speicher-Vaults zuerst, dann Ordner (in der App alle bekannten, im Browser nur der gerade gewählte).
  const rows: VaultRow[] = [
    ...appVaults.map((v): VaultRow => {
      const cur = state.kind === 'browser' && activeAppVaultId() === v.id;
      return { key: `app:${v.id}`, kind: 'app', appId: v.id, name: v.name, sub: 'App-Speicher', current: cur, spaceId: cur ? (link?.spaceId ?? null) : appVaultSpace(v.id) };
    }),
    ...(isTauri
      ? vaults.map((v): VaultRow => {
          const cur = v.path === current;
          return { key: `folder:${v.path}`, kind: 'folder', path: v.path, name: vaultName(v.path), sub: pretty(parentOf(v.path)), current: cur, spaceId: cur ? (link?.spaceId ?? null) : (v.spaceId ?? null) };
        })
      : state.kind === 'folder'
        ? [{ key: 'folder:current', kind: 'folder' as const, name: state.name, sub: 'Ordner', current: true, spaceId: link?.spaceId ?? null }]
        : []),
  ];

  const targetOf = (r: VaultRow): LinkTarget | null => {
    if (r.current) return currentLinkTarget();
    if (r.kind === 'app') return { kind: 'app', id: r.appId! };
    return r.path ? folderLinkFor(r.path) : null;
  };

  const openRow = (r: VaultRow) => {
    if (r.current) return close?.();
    void run(() => (r.kind === 'app' ? openAppVault(r.appId!) : openVault(r.path!, askMigration)));
  };

  async function removeRow(r: VaultRow) {
    if (r.kind === 'folder') return r.path ? forgetVault(r.path) : undefined;
    let cloud = r.spaceId ? ' Die Cloud-Kopie bleibt bestehen und erscheint danach unter „In der Cloud“.' : '';
    if (r.spaceId) {
      // Noch nicht hochgeladene Änderungen gibt es nur auf diesem Gerät – sie wären weg.
      const pending = await pendingChangesOfAppVault(r.appId!);
      if (pending === null) cloud += ' Ob noch Änderungen auf ihren Upload warten, ließ sich nicht prüfen – sie gingen verloren.';
      else if (pending > 0) cloud += ` ACHTUNG: ${pending} Änderung${pending === 1 ? '' : 'en'} ${pending === 1 ? 'ist' : 'sind'} noch nicht in der Cloud und ${pending === 1 ? 'geht' : 'gehen'} verloren. Öffne den Vault besser erst mit Internetverbindung, bis alles hochgeladen ist.`;
    }
    const ok = await confirmDialog(`App-Speicher „${r.name}“ entfernen? Alle Notizen darin werden von diesem Gerät gelöscht.${cloud}`, { confirmLabel: 'Entfernen', danger: true });
    if (ok) await run(() => removeAppVaultAndLink(r.appId!));
  }

  function rowMenu(r: VaultRow, e: React.MouseEvent) {
    // Sync ist an, läuft aber nicht (abgemeldet/gesperrt): das Naheliegende zuerst anbieten.
    const fix: CtxEntry[] =
      syncOn && r.current && r.spaceId && badge.fix
        ? [
            badge.fix === 'login'
              ? { label: 'Anmelden, um zu synchronisieren …', action: () => openLogin('Melde dich an, damit dieser Vault wieder synchronisiert wird.') }
              : { label: 'Konto entsperren, um zu synchronisieren …', action: () => openKeyDialog('unlock') },
            { type: 'separator' },
          ]
        : [];
    const entries: CtxEntry[] = [
      ...fix,
      { label: 'Öffnen', disabled: r.current, action: () => openRow(r) },
      ...(r.kind === 'app' ? [{ label: 'Umbenennen …', action: () => setRenaming({ id: r.appId!, name: r.name }) } as CtxEntry] : []),
      ...(syncOn && mode !== 'startup'
        ? ([
            { type: 'separator' },
            r.spaceId
              ? { label: 'Sync ausschalten …', action: () => void turnOff(r) }
              : { label: 'Sync einschalten', disabled: r.current && !!linkError, action: () => void turnOn(r) },
          ] as CtxEntry[])
        : []),
      { type: 'separator' },
      r.kind === 'app'
        ? { label: 'Entfernen …', danger: true, disabled: r.current || r.appId === DEFAULT_APP_VAULT, action: () => void removeRow(r) }
        : { label: 'Aus Liste entfernen', disabled: r.current || !r.path, action: () => void removeRow(r) },
    ];
    showContextMenu(e, entries);
  }

  async function turnOn(r: VaultRow) {
    const t = targetOf(r);
    if (t) await sync.turnOn(t, r.name);
  }
  async function turnOff(r: VaultRow) {
    const t = targetOf(r);
    if (t) await sync.turnOff(t, r.name);
  }

  const shownError = error ?? (sync.error || null);

  const panel = (
    <div className={`vm vm-${mode}`} ref={ref} role={mode === 'overlay' ? 'dialog' : undefined} aria-modal={mode === 'overlay' || undefined} aria-label="Vaults">
      <aside className="vm-list" aria-label="Deine Vaults">
        {rows.length === 0 && <p className="vm-empty">Noch keine Vaults. Erstelle rechts einen neuen oder öffne einen Ordner.</p>}
        <ul>
          {rows.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                className="vm-vault"
                aria-current={r.current ? 'true' : undefined}
                disabled={busy}
                onClick={() => openRow(r)}
                onContextMenu={(e) => rowMenu(r, e)}
              >
                <span className="vm-vault-line">
                  <span className="vm-vault-name">{r.name}</span>
                  {r.spaceId && syncOn && <CloudBadge live={r.current} />}
                </span>
                <span className="vm-vault-path">
                  {r.sub}
                  {r.spaceId && syncOn && r.current && (
                    <>
                      {' · '}
                      <CloudStatusText />
                    </>
                  )}
                </span>
              </button>
              <button type="button" className="vm-more" aria-label={`Optionen für ${r.name}`} onClick={(e) => rowMenu(r, e)}>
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
        {mode !== 'settings' && (
          <div className="vm-brand">
            <span className="mb-about-logo vm-logo" aria-hidden="true" />
            <h1>Mitschrift</h1>
            <p>Version {APP_VERSION}</p>
          </div>
        )}

        {shownError && (
          <p className="vm-error" role="alert">
            {shownError}
          </p>
        )}
        {linkError && (
          <p className="vm-error" role="alert">
            Der Sync-Status dieses Vaults ließ sich nicht lesen („Sync aus“ ist hier nicht sicher). {linkError.message} Der Sync wurde nicht eingeschaltet.
          </p>
        )}
        {gone.map((n) => (
          <div key={n.at} className="vm-note-row">
            <p className="vm-note" style={{ flex: 1 }}>
              Die Cloud-Kopie von „{n.name}“ wurde gelöscht. Der Vault ist nicht mehr synchronisiert; deine Notizen auf diesem Gerät sind unverändert.
            </p>
            <button type="button" className="b-btn" onClick={() => dismissGoneNotice(n.at)}>
              OK
            </button>
          </div>
        ))}

        {view === 'home' ? (
          <>
            {syncOn && mode !== 'startup' && <CloudSection busy={busy || sync.busy} run={run} />}
            <div className="vm-card">
              {isTauri && (
                <Row title="Neuen Vault erstellen" text="Lege einen neuen Ordner für deine Notizen an.">
                  <button type="button" className="b-btn b-btn-primary" onClick={() => setView('create')} disabled={busy} autoFocus={mode === 'startup'}>
                    Erstellen
                  </button>
                </Row>
              )}
              {isTauri && (
                <Row title="Ordner als Vault öffnen" text="Wähle einen vorhandenen Ordner – zum Beispiel einen, den du schon mit Mitschrift nutzt.">
                  <button type="button" className="b-btn" onClick={() => void run(() => openFolderAsVault(askMigration))} disabled={busy}>
                    Öffnen
                  </button>
                </Row>
              )}
              <form
                className="vm-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newName.trim()) return;
                  void run(async () => {
                    const info = createAppVault(newName);
                    setNewName('');
                    await openAppVault(info.id);
                  });
                }}
              >
                <div>
                  <h2>Neuer App-Speicher</h2>
                  <p>Ein weiterer Vault, dessen Notizen in der App liegen (ohne Ordner) – auch auf dem Telefon.</p>
                </div>
                <span style={{ display: 'flex', gap: 8, flex: 'none' }}>
                  <input className="vm-input" style={{ width: 130 }} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Name" aria-label="Name des App-Speichers" />
                  <button type="submit" className="b-btn" style={{ minWidth: 0 }} disabled={busy || !newName.trim()}>
                    Erstellen
                  </button>
                </span>
              </form>
              {isTauri && state.kind !== 'browser' && (
                <Row title="Ohne Ordner arbeiten" text="Die Notizen liegen im App-Speicher statt in Dateien. Später jederzeit umstellbar.">
                  <button type="button" className="b-btn" onClick={() => void run(switchToBuiltinStorage)} disabled={busy}>
                    App-Speicher
                  </button>
                </Row>
              )}
            </div>
          </>
        ) : (
          <CreateVault busy={busy} pretty={pretty} onBack={() => setView('home')} onCreate={(parent, name) => run(() => createVault(parent, name, askMigration))} />
        )}
      </main>
      {renaming && (
        <div className="vm-modal" onMouseDown={() => setRenaming(null)}>
          <form
            className="vm-card"
            role="dialog"
            aria-modal="true"
            aria-label="Umbenennen"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const r = renaming;
              if (!r.name.trim()) return;
              void run(async () => {
                await renameVault(r.id, r.name);
                setRenaming(null);
              });
            }}
          >
            <h2>App-Speicher umbenennen</h2>
            <input className="vm-input" style={{ width: '100%' }} value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })} aria-label="Neuer Name" autoFocus />
            <div className="vm-actions" style={{ gap: 8, paddingTop: 14 }}>
              <button type="button" className="b-btn" onClick={() => setRenaming(null)}>
                Abbrechen
              </button>
              <button type="submit" className="b-btn b-btn-primary" disabled={!renaming.name.trim() || busy}>
                Umbenennen
              </button>
            </div>
          </form>
        </div>
      )}
      {sync.modal}
      {mode === 'startup' && (
        <>
          <DialogHost />
          <ContextMenuHost />
        </>
      )}
    </div>
  );
  // Aus der laufenden App: kleines Fenster über dem Hauptfenster; ein Klick daneben schließt es.
  return mode === 'overlay' ? (
    <div className="vm-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close?.()}>
      {panel}
    </div>
  ) : (
    panel
  );
}

/** „In der Cloud“: die eigenen synchronisierten Vaults des Kontos, die auf diesem Gerät noch fehlen. */
function CloudSection({ busy, run }: { busy: boolean; run: (job: () => Promise<unknown>) => Promise<void> }) {
  const { user } = useSession();
  const keyState = useKeyState();
  const version = useLinkVersion();
  const [list, setList] = useState<CloudVault[] | null>(null);
  const [problem, setProblem] = useState('');
  const [reload, setReload] = useState(0);
  const userId = user?.id;

  useEffect(() => {
    setProblem('');
    if (!userId || keyState !== 'ready') return setList(null);
    let stale = false;
    listCloudVaults().then(
      (l) => !stale && setList(l),
      (e: unknown) => !stale && (setList(null), setProblem(e instanceof Error ? e.message : 'Die Liste ließ sich nicht laden.')),
    );
    return () => {
      stale = true;
    };
  }, [userId, keyState, version, reload]);

  return (
    <div className="vm-card" aria-label="In der Cloud">
      <div className="vm-row vm-cloud-row">
        <div className="vm-cloud-title">
          <CloudBadge />
          <div>
            <h2>In der Cloud</h2>
            <p>
              {!userId
                ? 'Melde dich an, um deine synchronisierten Vaults auf diesem Gerät zu öffnen.'
                : keyState === 'setup'
                  ? 'Richte die Verschlüsselung deines Kontos ein, um deine Vaults zu sehen.'
                  : keyState !== 'ready'
                    ? 'Entsperre dein Konto, um deine synchronisierten Vaults zu sehen.'
                    : problem
                      ? problem
                      : list === null
                        ? 'Lade …'
                        : list.length === 0
                          ? 'Alle deine synchronisierten Vaults sind schon auf diesem Gerät.'
                          : 'Deine synchronisierten Vaults, die hier noch fehlen:'}
            </p>
          </div>
        </div>
        {!userId ? (
          <button type="button" className="b-btn b-btn-primary" onClick={() => openLogin('Melde dich an, um deine Vaults aus der Cloud zu öffnen.')}>
            Anmelden
          </button>
        ) : keyState === 'setup' || keyState === 'locked' ? (
          <button type="button" className="b-btn b-btn-primary" onClick={() => openKeyDialog(keyState === 'setup' ? 'setup' : 'unlock')}>
            {keyState === 'setup' ? 'Einrichten' : 'Entsperren'}
          </button>
        ) : problem ? (
          <button type="button" className="b-btn" onClick={() => setReload((n) => n + 1)}>
            Erneut versuchen
          </button>
        ) : null}
      </div>
      {list?.map((v) => (
        <div key={v.spaceId} className="vm-row vm-cloud-row">
          <div className="vm-cloud-title">
            <CloudBadge />
            <div>
              <h2>{v.name}</h2>
              <p>{v.anonymous ? 'Älterer Vault ohne Namen.' : 'Noch nicht auf diesem Gerät.'}</p>
            </div>
          </div>
          <div className="vm-cloud-actions">
            <button type="button" className="b-btn" disabled={busy} onClick={() => void run(() => openCloudInAppStorage(v))}>
              Im App-Speicher öffnen
            </button>
            {folderSupported && (
              <button type="button" className="b-btn" disabled={busy} onClick={() => void run(() => openCloudInFolder(v.spaceId))} title="Wähle einen neuen oder leeren Ordner">
                In Ordner laden
              </button>
            )}
          </div>
        </div>
      ))}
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
