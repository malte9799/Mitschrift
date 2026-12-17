import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import { confirmDialog } from '@/ui/Dialog';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { ApiError, SUBSCRIPTION_HINT, useBilling, useSession } from '@/account';
import { createShareLink, getSyncConfig, revokeShareLink, shareLinkFor, useMyRole, useNoteShares, useSyncGate, useSyncStatus } from '@/sync';
import type { ShareRole } from '@/sync/share';
import { betaEnabled } from '@/sync/beta';
import '@/styles/report.css';
import '@/styles/share.css';

/** „Link teilen …“: eine Notiz per Link lesen oder bearbeiten lassen, auch ohne Konto. Entstehen darf er nur hinter dem Beta-Schalter. */

let openFor: { id: string; title: string } | null = null;
const listeners = new Set<() => void>();
export function openShareDialog(note: { id: string; title: string }) {
  openFor = { id: note.id, title: note.title };
  listeners.forEach((l) => l());
}
function closeShareDialog() {
  openFor = null;
  listeners.forEach((l) => l());
}
const useOpenFor = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => openFor,
  );

/** Menüeintrag nur im Beta (nur dann gibt es Sync). */
export const canShareLinks = () => betaEnabled();

/** Einmal im Layout einbinden. */
export function ShareDialogHost() {
  const target = useOpenFor();
  return createPortal(
    <AnimatePresence>
      {target && (
        <motion.div className="dialog-backdrop" onMouseDown={closeShareDialog} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <SharePanel noteId={target.id} title={target.title} onClose={closeShareDialog} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

const ROLE_LABEL: Record<ShareRole, string> = { read: 'Lesen', edit: 'Bearbeiten' };
const day = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });

function SharePanel({ noteId, title, onClose }: { noteId: string; title: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true, () => ref.current?.querySelector<HTMLElement>('button.share-mode'));
  const { user } = useSession();
  const billing = useBilling(user?.id);
  const gate = useSyncGate();
  const role = useMyRole();
  const status = useSyncStatus();
  const shares = useNoteShares(noteId);
  const [mode, setMode] = useState<ShareRole>('read');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needsSub, setNeedsSub] = useState(false);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const configured = !!getSyncConfig();
  const running = status.conn !== 'off' && gate === 'ok';
  // Das Abo des Bereichs-Besitzers zählt; für Besitzer sehen wir es schon vorher, für Mitglieder entscheidet der Server.
  const ownerWithoutSub = role === 'owner' && billing !== null && !billing.active;
  const blocked = !configured
    ? 'Link-Freigaben brauchen den Sync. Richte ihn unter Einstellungen → Sync ein (Bereich erstellen), dann kannst du Notizen per Link teilen.'
    : !running
      ? 'Der Sync läuft gerade nicht (nicht angemeldet, gesperrt oder noch am Starten). Sobald er läuft, kannst du hier Links erstellen.'
      : role === 'viewer'
        ? 'In diesem Bereich darfst du nur lesen. Links erstellen kann, wer bearbeiten darf.'
        : '';

  async function copy(url: string, key: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? '' : c)), 2000);
    } catch {
      setError('Kopieren ging nicht – markiere den Link und kopiere ihn von Hand.');
    }
  }

  async function create() {
    setBusy(true);
    setError('');
    setNeedsSub(false);
    try {
      const { shareId, url } = await createShareLink(noteId, mode);
      await copy(url, shareId);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setNeedsSub(true);
      else setError(e instanceof Error ? e.message : 'Der Link ließ sich nicht erstellen.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(shareId: string, label: string) {
    if (!(await confirmDialog(`Den ${label}-Link widerrufen? Er funktioniert dann sofort nicht mehr, alle, die ihn geöffnet haben, verlieren den Zugriff.`, { confirmLabel: 'Widerrufen', danger: true }))) return;
    setError('');
    try {
      await revokeShareLink(shareId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Der Link ließ sich nicht widerrufen.');
    }
  }

  return (
    <motion.div
      ref={ref}
      className="report-dialog share-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-title"
      onMouseDown={(e) => e.stopPropagation()}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: 'spring', bounce: 0.2, duration: 0.35 }}
    >
      <header className="report-head">
        <h2 id="share-title">Link teilen{title ? ` – ${title}` : ''}</h2>
        <button type="button" className="report-close" onClick={onClose} aria-label="Schließen">
          <Icon name="x" />
        </button>
      </header>
      <div className="report-body">
        {blocked ? (
          <p className="share-warn">{blocked}</p>
        ) : (
          <>
            <p className="report-note">Wer den Link hat, braucht kein Konto. Der Schlüssel steckt im Link (nach dem „#“) und geht nie an den Server – die Notiz bleibt Ende-zu-Ende-verschlüsselt.</p>
            <div className="share-modes" role="radiogroup" aria-label="Was dürfen Besucher?">
              {(['read', 'edit'] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} className={`share-mode${mode === m ? ' is-on' : ''}`} onClick={() => setMode(m)}>
                  <strong>{m === 'read' ? 'Lesen' : 'Bearbeiten'}</strong>
                  <small>{m === 'read' ? 'Nur ansehen, Änderungen live sehen' : 'Gemeinsam schreiben, mit Cursor'}</small>
                </button>
              ))}
            </div>
            {(ownerWithoutSub || needsSub) && <p className="share-warn is-error">{SUBSCRIPTION_HINT}</p>}
            <div className="report-actions">
              <button type="button" className="b-btn b-btn-primary" onClick={create} disabled={busy || ownerWithoutSub}>
                <Icon name="link" /> Link erstellen und kopieren
              </button>
            </div>
          </>
        )}
        {error && <p className="share-warn is-error" role="alert">{error}</p>}

        {shares.length > 0 && (
          <>
            <h3 className="report-note" style={{ fontWeight: 600, color: 'var(--ink)' }}>Aktive Links</h3>
            <ul className="share-list">
              {shares.map(({ shareId, entry }) => {
                const url = shareLinkFor(shareId, entry);
                return (
                  <li key={shareId} className="share-item">
                    <div className="share-item-head">
                      <span>
                        {ROLE_LABEL[entry.role]} <small>· erstellt am {day(entry.createdAt)}</small>
                      </span>
                    </div>
                    <div className="share-url">{url}</div>
                    <div className="share-item-actions">
                      <button type="button" className="b-btn" onClick={() => void copy(url, shareId)}>
                        <Icon name={copied === shareId ? 'check' : 'copy'} /> {copied === shareId ? 'Kopiert' : 'Kopieren'}
                      </button>
                      <button type="button" className="b-btn" onClick={() => void revoke(shareId, ROLE_LABEL[entry.role])}>
                        <Icon name="trash" /> Widerrufen
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <p className="share-warn">
          Von „Lesen“ zu „Bearbeiten“ (oder zurück) wechseln geht nur mit einem neuen Link: erstelle ihn und widerrufe den alten. Die Änderungen laufen über deine Geräte – ist gerade keines online, sehen andere den
          letzten Stand, und ihre Änderungen kommen an, sobald eines wieder online ist. Bilder und Dateien werden noch nicht mitgeteilt.
        </p>
      </div>
    </motion.div>
  );
}
