import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { describeAgent } from './AccountSettings';
import { openKeyDialog } from './keyDialogStore';
import { getKeyState, useKeyState } from './keyState';
import { CheckCode } from './PairViews';
import { PasskeyError, listPasskeys, passkeySupport, unlockWithPasskey, type PasskeyInfo, type PasskeySupport } from './passkey';
import {
  claimUnlockRequest,
  dropUnlockRequest,
  ensureUnlockRequest,
  listUnlockRequests,
  openRequest,
  pollUnlockRequest,
  type Answer,
  type UnlockRequest,
  UnlockProtocolError,
  PROTOCOL_FAILED,
} from './unlock';
import { connectUserChannel } from './userChannel';
import { useSession } from './useSession';

/** Sekunden bis `expiresAt`. */
function useLeft(expiresAt: number | undefined): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.round((expiresAt - Date.now()) / 1000)));
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [expiresAt]);
  return left;
}

/**
 * Gesperrtes Gerät: legt von selbst eine Freigabe-Anfrage an und zeigt den Abgleichscode, sobald ein anderes Gerät des Kontos sie
 * geöffnet hat. Die Antwort kommt über den Nutzer-Kanal (und alle 2 s per Abfrage als Rückfall).
 */
function UnlockRequestWait({ onDone }: { onDone: () => void }) {
  const [req, setReq] = useState<UnlockRequest | null>(null);
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'wait' | 'rejected' | 'expired' | 'failed'>('wait');
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const left = useLeft(req?.expiresAt);

  useEffect(() => {
    let stop = false;
    let off: (() => void) | undefined;
    let check: () => void = () => {};
    setReq(null);
    setCode('');
    setError('');
    setPhase('wait');
    const timer = window.setInterval(() => check(), 2000);
    ensureUnlockRequest().then(
      (r) => {
        if (stop) return;
        setReq(r);
        let busy = false;
        let dead = false;
        check = () => {
          if (busy || stop || dead) return;
          busy = true;
          pollUnlockRequest(r)
            .then(async (p) => {
              if (stop) return;
              if (p.status === 'viewed') setCode(p.code);
              if (p.status === 'pending') setCode('');
              if (p.status === 'rejected' || p.status === 'expired') {
                dropUnlockRequest();
                setPhase(p.status);
              }
              if (p.status === 'approved') {
                await claimUnlockRequest(r);
                dropUnlockRequest();
                onDone();
              }
            })
            .catch((e) => {
              if (stop) return;
              if (e instanceof UnlockProtocolError) {
                // Etwas wurde zwischen den Geräten verändert: aufhören, nichts abholen.
                dead = true;
                dropUnlockRequest();
                setCode('');
                return setPhase('failed');
              }
              setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.');
            })
            .finally(() => (busy = false));
        };
        off = connectUserChannel((n) => n.id === r.id && check(), check);
        check();
      },
      (e) => !stop && setError(e instanceof Error ? e.message : 'Die Anfrage konnte nicht gestellt werden.'),
    );
    return () => {
      stop = true;
      window.clearInterval(timer);
      off?.();
    };
  }, [round, onDone]);

  const gone = phase !== 'wait' || (!!req && left === 0);
  const failed = phase === 'failed';
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <h3 style={{ margin: 0 }}>Bestätige auf einem deiner anderen Geräte</h3>
      {!gone && (
        <p style={{ margin: 0 }}>
          Auf deinen anderen, entsperrten Geräten erscheint jetzt „Neues Gerät möchte Zugriff“. Zulassen – fertig.
        </p>
      )}
      {!gone && code && (
        <p style={{ margin: 0, textAlign: 'center' }}>
          <CheckCode code={code} />
          <br />
          <span className="mb-settings-value">Der Code muss auf dem anderen Gerät genauso stehen. Sonst dort „Ablehnen“.</span>
        </p>
      )}
      {!gone && req && <span className="mb-settings-value">{code ? 'Warte auf Bestätigung …' : 'Warte auf ein anderes Gerät …'} Noch {left} s gültig.</span>}
      {phase === 'rejected' && <span role="alert">Dein anderes Gerät hat die Anfrage abgelehnt.</span>}
      {failed && <span role="alert">{PROTOCOL_FAILED}</span>}
      {gone && phase !== 'rejected' && !failed && <span role="alert">Die Anfrage ist abgelaufen.</span>}
      {gone && (
        <button type="button" className="b-btn b-btn-primary" onClick={() => (dropUnlockRequest(), setRound((n) => n + 1))}>
          Neue Anfrage senden
        </button>
      )}
      {!req && !error && <span className="mb-settings-value">Sende Anfrage …</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

/** Entsperren-Bildschirm für ein gesperrtes Gerät: Freigabe auf anderem Gerät (Standard), Passkey, QR-Code, Wiederherstellungsschlüssel. */
export function LockedScreen({ onDone }: { onDone: () => void }) {
  const [support, setSupport] = useState<PasskeySupport>('no');
  const [passkeys, setPasskeys] = useState<PasskeyInfo[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stop = false;
    void passkeySupport().then((s) => !stop && setSupport(s));
    // Vorher laden: Safari verlangt die Berührung direkt nach dem Tippen auf die Schaltfläche.
    listPasskeys().then(
      (l) => !stop && setPasskeys(l),
      () => undefined,
    );
    return () => {
      stop = true;
    };
  }, []);

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <UnlockRequestWait onDone={onDone} />
      <div style={{ display: 'grid', gap: 6 }}>
        <span className="mb-settings-value">Oder anders entsperren:</span>
        <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
          {support !== 'no' && passkeys.length > 0 && (
            <button
              type="button"
              className="b-btn"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setError('');
                unlockWithPasskey(passkeys).then(
                  () => onDone(),
                  (e) => (e instanceof PasskeyError && e.code === 'cancelled' ? undefined : setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.'), setBusy(false)),
                );
              }}
            >
              Mit Passkey entsperren
            </button>
          )}
          <button type="button" className="b-btn" onClick={() => openKeyDialog('pair')}>
            QR-Code
          </button>
          <button type="button" className="b-btn" onClick={() => openKeyDialog('recovery')}>
            Wiederherstellungsschlüssel
          </button>
        </span>
        {error && <span role="alert">{error}</span>}
      </div>
    </div>
  );
}

/**
 * Entsperrtes Gerät: erfährt sofort von „Neues Gerät möchte Zugriff“ (Nutzer-Kanal) und fragt zusätzlich beim Zurückkehren in die App nach
 * (Fokus/Sichtbarkeit) sowie alle 30 s, solange die Seite sichtbar ist. Zeigt den Dialog mit Abgleichscode: Zulassen oder Ablehnen.
 */
export function UnlockInbox() {
  const { user } = useSession();
  const keyState = useKeyState();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const current = useRef<Answer | null>(null);
  const busy = useRef(false);
  // Auf diesem Gerät weggeklickte Anfragen nicht gleich wieder zeigen (andere Geräte dürfen sie übernehmen).
  const dismissed = useRef(new Set<string>());
  current.current = answer;
  const active = !!user && keyState === 'ready';

  const refresh = useCallback(async () => {
    if (busy.current || current.current || document.visibilityState === 'hidden' || getKeyState() !== 'ready') return;
    busy.current = true;
    try {
      const open = (await listUnlockRequests()).find((r) => !r.taken && r.expiresAt > Date.now() && !dismissed.current.has(r.id));
      if (open) setAnswer(await openRequest(open));
    } catch {
      /* kein Netz oder ein anderes Gerät war schneller */
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    const off = connectUserChannel((n) => {
      if (n.op === 'resolved' && current.current?.id === n.id) return;
      void refresh();
    }, refresh);
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    const timer = window.setInterval(onVisible, 30000);
    void refresh();
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.clearInterval(timer);
    };
  }, [active, refresh]);

  const close = useCallback(() => {
    const a = current.current;
    setAnswer(null);
    if (a) dismissed.current.add(a.id);
    if (a) void a.release().catch(() => undefined);
  }, []);

  return <ApprovalDialog answer={active ? answer : null} onClose={close} onFinished={() => setAnswer(null)} />;
}

function ApprovalDialog({ answer, onClose, onFinished }: { answer: Answer | null; onClose: () => void; onFinished: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const approveRef = useRef<HTMLButtonElement>(null);
  const left = useLeft(answer?.expiresAt);
  useFocusTrap(ref, !!answer, () => approveRef.current);

  useEffect(() => {
    setBusy(false);
    setError('');
    setCode(null);
    if (!answer) return;
    // Commit-Reveal: erst wenn das neue Gerät seinen Zufallswert genannt hat, steht der Code fest.
    const signal = { cancelled: false };
    answer.waitForCode(signal).then(
      (c) => !signal.cancelled && setCode(c),
      (e) => !signal.cancelled && setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.'),
    );
    return () => {
      signal.cancelled = true;
    };
  }, [answer]);

  useEffect(() => {
    if (answer && left === 0) onClose();
  }, [answer, left, onClose]);

  useEffect(() => {
    if (!answer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(ref.current)) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [answer, onClose]);

  const act = (job: () => Promise<void>) => {
    setBusy(true);
    setError('');
    job().then(
      () => onFinished(),
      (e) => (setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.'), setBusy(false)),
    );
  };

  return (
    <AnimatePresence>
      {answer && (
        <motion.div className="dialog-backdrop" onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div
            ref={ref}
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Neues Gerät möchte Zugriff"
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.35 }}
            style={{ display: 'grid', gap: 12, maxWidth: 460 }}
          >
            <h2 style={{ margin: 0 }}>Neues Gerät möchte Zugriff</h2>
            <p style={{ margin: 0 }}>
              {describeAgent(answer.device.userAgent)}
              {answer.device.place ? `, ${answer.device.place}` : ''}. Zulassen?
            </p>
            <p style={{ margin: 0, textAlign: 'center' }}>
              {code ? <CheckCode code={code} /> : <span className="mb-settings-value">Sichere Verbindung wird geprüft …</span>}
              <br />
              <span className="mb-settings-value">Steht derselbe Code auf dem neuen Gerät? Nur dann zulassen – sonst „Ablehnen“. Noch {left} s.</span>
            </p>
            <span className="mb-settings-btns">
              <button ref={approveRef} type="button" className="b-btn b-btn-primary" disabled={busy || !code} onClick={() => act(() => answer.approve())}>
                Zulassen
              </button>
              <button type="button" className="b-btn" disabled={busy} onClick={() => act(() => answer.reject())}>
                Ablehnen
              </button>
            </span>
            {error && <span role="alert">{error}</span>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
