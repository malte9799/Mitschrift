import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { closeKeyDialog, keyDialogState, openKeyDialog, subscribeKeyDialog } from './keyDialogStore';
import { extractRecoveryKey } from '@/sync/keys';
import { finishSetup, prepareSetup, regenerateRecoveryKey, unlockWithRecovery, type PendingSetup } from './keyState';
import { ApiError } from './client';
import { AddDevice, OfferPaste, PairShow } from './PairViews';
import { passkeySupport } from './passkey';
import { AddPasskeyButton } from './PasskeyViews';
import { LockedScreen } from './UnlockViews';
import { saveFile } from '@/platform/saveFile';

/** Dateiname und Inhalt der Sicherung des Wiederherstellungsschlüssels. */
function downloadRecovery(recovery: string) {
  const text = `Mitschrift – Wiederherstellungsschlüssel\n\n${recovery}\n\nMit diesem Schlüssel entsperrst du deine verschlüsselten Notizen, wenn du alle Geräte verloren hast.\nBewahre ihn sicher auf (Passwortmanager oder ausgedruckt). Wer ihn kennt, kann dein Konto entschlüsseln; ohne ihn ist bei Geräteverlust nichts zu retten.\n`;
  // Über saveFile: in der Desktop-App tut ein `<a download>` mit Blob nichts, dort kommt der Speichern-Dialog.
  return saveFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'mitschrift-wiederherstellungsschluessel.txt');
}

/** Wiederherstellungsschlüssel anzeigen; erst wer die erste Gruppe abtippt, darf bestätigen. */
function RecoveryStep({ recovery, busy, error, confirmLabel, onConfirm }: { recovery: string; busy: boolean; error: string; confirmLabel: string; onConfirm: () => void }) {
  const [typed, setTyped] = useState('');
  const [copied, setCopied] = useState(false);
  const first = recovery.split('-')[0];
  const ok = typed.trim().toUpperCase() === first;
  return (
    <>
      <p style={{ margin: 0 }}>
        Das ist dein <strong>Wiederherstellungsschlüssel</strong>. Du siehst ihn nur jetzt. Wenn du alle Geräte verlierst, ist er der einzige Weg zurück zu deinen verschlüsselten Notizen – wir können ihn nicht
        wiederherstellen.
      </p>
      <code aria-label="Wiederherstellungsschlüssel" style={{ display: 'block', padding: 10, userSelect: 'all', wordBreak: 'break-word', lineHeight: 1.6, letterSpacing: '0.04em' }}>
        {recovery}
      </code>
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        <button
          type="button"
          className="b-btn"
          onClick={() => void navigator.clipboard.writeText(recovery).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1500)))}
        >
          {copied ? 'Kopiert' : 'Kopieren'}
        </button>
        <button type="button" className="b-btn" onClick={() => void downloadRecovery(recovery)}>
          Als Textdatei sichern
        </button>
      </span>
      <label style={{ display: 'grid', gap: 4 }}>
        <span className="mb-settings-value">Zur Bestätigung: Tippe die erste Gruppe ab ({first.length} Zeichen, ganz links).</span>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={4} autoComplete="off" spellCheck={false} placeholder="XXXX" aria-label="Erste Gruppe des Schlüssels" style={{ maxWidth: 120 }} />
      </label>
      <button type="button" className="b-btn b-btn-primary" disabled={!ok || busy} onClick={onConfirm}>
        {confirmLabel}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

/** Verschlüsselung einrichten · mit dem Wiederherstellungsschlüssel entsperren · Wiederherstellungsschlüssel neu erzeugen. */
export function KeyDialog() {
  const { mode, reason } = useSyncExternalStore(subscribeKeyDialog, keyDialogState, keyDialogState);
  const [setup, setSetup] = useState<PendingSetup | null>(null);
  const [regen, setRegen] = useState<{ recovery: string; commit: () => Promise<void> } | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offerPasskey, setOfferPasskey] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useFocusTrap(dialogRef, !!mode, () => inputRef.current);

  useEffect(() => {
    setSetup(null);
    setRegen(null);
    setText('');
    setError('');
    setOfferPasskey(false);
    if (mode === 'setup') void prepareSetup().then(setSetup, (e) => setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.'));
    if (mode === 'regenerate') void regenerateRecoveryKey().then(setRegen, (e) => setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.'));
  }, [mode]);

  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(dialogRef.current)) {
        e.stopPropagation();
        closeKeyDialog();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mode]);

  async function run(job: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await job();
      closeKeyDialog();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Das hat nicht geklappt.');
    }
    setBusy(false);
  }

  const title =
    mode === 'setup'
      ? 'Verschlüsselung einrichten'
      : mode === 'regenerate'
      ? 'Neuer Wiederherstellungsschlüssel'
      : mode === 'pair'
      ? 'Mit QR-Code entsperren'
      : mode === 'approve'
      ? 'Neues Gerät hinzufügen'
      : mode === 'recovery'
      ? 'Mit Wiederherstellungsschlüssel entsperren'
      : 'Gerät entsperren';

  return (
    <AnimatePresence>
      {mode && (
        <motion.div className="dialog-backdrop" onMouseDown={closeKeyDialog} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div
            ref={dialogRef}
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.35 }}
            style={{ display: 'grid', gap: 12, maxWidth: 460 }}
          >
            <h2 style={{ margin: 0 }}>{title}</h2>
            {reason && <p style={{ margin: 0 }}>{reason}</p>}

            {mode === 'setup' && offerPasskey && (
              <>
                <p style={{ margin: 0 }}>
                  Die Verschlüsselung ist eingerichtet. Willst du dir das Entsperren neuer Geräte leichter machen? Mit einem <strong>Passkey</strong> (Face ID, Touch ID) entsperrst du später ohne Wiederherstellungsschlüssel.
                </p>
                <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
                  <AddPasskeyButton primary onAdded={closeKeyDialog} />
                </span>
              </>
            )}

            {mode === 'setup' &&
              !offerPasskey &&
              (setup ? (
                <RecoveryStep
                  recovery={setup.recovery}
                  busy={busy}
                  error={error}
                  confirmLabel="Ich habe ihn gesichert – einrichten"
                  onConfirm={() =>
                    void (async () => {
                      setBusy(true);
                      setError('');
                      try {
                        await finishSetup(setup);
                        // Passkey gleich anbieten, wenn der Browser es kann; dann bleibt der Dialog offen.
                        if ((await passkeySupport()) !== 'no') setOfferPasskey(true);
                        else closeKeyDialog();
                      } catch (e) {
                        setError(e instanceof ApiError ? e.message : 'Das hat nicht geklappt.');
                      }
                      setBusy(false);
                    })()
                  }
                />
              ) : (
                <span className="mb-settings-value">{error || 'Erzeuge Schlüssel …'}</span>
              ))}

            {mode === 'regenerate' &&
              (regen ? (
                <>
                  <p style={{ margin: 0 }}>Der bisherige Wiederherstellungsschlüssel wird ungültig, sobald du bestätigst.</p>
                  <RecoveryStep recovery={regen.recovery} busy={busy} error={error} confirmLabel="Ich habe ihn gesichert – ersetzen" onConfirm={() => void run(regen.commit)} />
                </>
              ) : (
                <span className="mb-settings-value">{error || 'Erzeuge Schlüssel …'}</span>
              ))}

            {mode === 'pair' && (
              <>
                <PairShow onDone={closeKeyDialog} />
                <OfferPaste onDone={closeKeyDialog} />
              </>
            )}
            {mode === 'approve' && <AddDevice onDone={closeKeyDialog} />}
            {mode === 'unlock' && <LockedScreen onDone={closeKeyDialog} />}

            {mode === 'recovery' && (
              <form
                style={{ display: 'grid', gap: 10 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (busy) return;
                  void (async () => {
                    setBusy(true);
                    setError('');
                    const ok = await unlockWithRecovery(text).catch(() => false);
                    setBusy(false);
                    if (ok) closeKeyDialog();
                    else setError('Der Wiederherstellungsschlüssel passt nicht.');
                  })();
                }}
              >
                <p style={{ margin: 0 }}>Dieses Gerät kennt den Schlüssel deines Kontos noch nicht. Gib den Wiederherstellungsschlüssel ein, den du beim Einrichten gesichert hast.</p>
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="XXXX-XXXX-XXXX-…"
                  aria-label="Wiederherstellungsschlüssel"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  style={{ fontFamily: 'var(--font-mono, monospace)' }}
                />
                <button type="submit" className="b-btn b-btn-primary" disabled={busy || !text.trim()}>
                  Entsperren
                </button>
                {error && <span role="alert">{error}</span>}
                <label className="b-btn" style={{ justifySelf: 'start', cursor: 'pointer' }}>
                  Gesicherte Textdatei wählen
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      void f.text().then((t) => {
                        const key = extractRecoveryKey(t);
                        if (key) (setText(key), setError(''));
                        else setError('In der Datei steht kein Wiederherstellungsschlüssel.');
                      });
                    }}
                  />
                </label>
                <button type="button" className="b-btn" onClick={() => openKeyDialog('unlock')}>
                  Stattdessen auf einem anderen Gerät bestätigen
                </button>
              </form>
            )}

            <button type="button" className="b-btn" onClick={closeKeyDialog}>
              {mode === 'setup' ? 'Später' : 'Abbrechen'}
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
