import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isTopDialog, useFocusTrap } from './useFocusTrap';

/**
 * Ersatz für window.confirm/alert/prompt im App-Design (die nativen Dialoge folgen nicht dem Theme – und in der
 * Desktop-App, WKWebView, erscheinen sie gar nicht: confirm liefert dort immer false, prompt null).
 */
interface DialogRequest {
  message: string;
  confirmLabel: string;
  cancelLabel: string | null;
  danger: boolean;
  /** Trotz `danger` den Bestätigen-Knopf vorauswählen – nur für Aktionen, die sich zurückholen lassen oder keinen Inhalt kosten. */
  preselect?: boolean;
  /** Mehrere Antworten statt Ja/Nein (siehe `choiceDialog`); `resolve` bekommt dann den Wert der gewählten Antwort. */
  choices?: { value: string; label: string; danger?: boolean }[];
  /** Texteingabe (siehe `promptDialog`); `resolve` bekommt dann den eingegebenen Text. */
  input?: { initial: string };
  resolve: (ok: boolean | string) => void;
}

let current: DialogRequest | null = null;
const listeners = new Set<() => void>();

function show(req: Omit<DialogRequest, 'resolve'>) {
  current?.resolve(false);
  return new Promise<boolean>((resolve) => {
    current = { ...req, resolve: (v) => resolve(v === true) };
    listeners.forEach((l) => l());
  });
}

function close(ok: boolean | string) {
  const req = current;
  current = null;
  listeners.forEach((l) => l());
  req?.resolve(ok);
}

export function confirmDialog(message: string, opts: { confirmLabel?: string; cancelLabel?: string; danger?: boolean; preselect?: boolean } = {}) {
  return show({ message, preselect: opts.preselect, confirmLabel: opts.confirmLabel ?? 'OK', cancelLabel: opts.cancelLabel ?? 'Abbrechen', danger: opts.danger ?? false });
}

/** Frage mit mehreren Antworten (jede ein Knopf, untereinander). Liefert den Wert der gewählten Antwort, `null` bei Abbrechen. */
export function choiceDialog<T extends string>(message: string, choices: { value: T; label: string; danger?: boolean }[], opts: { cancelLabel?: string } = {}): Promise<T | null> {
  current?.resolve(false);
  return new Promise<T | null>((resolve) => {
    current = {
      message,
      confirmLabel: '',
      cancelLabel: opts.cancelLabel ?? 'Abbrechen',
      danger: true,
      choices,
      resolve: (v) => resolve(typeof v === 'string' ? (v as T) : null),
    };
    listeners.forEach((l) => l());
  });
}

/** Frage mit Texteingabe. Liefert den Text (getrimmt), `null` bei Abbrechen. */
export function promptDialog(message: string, initial = '', opts: { confirmLabel?: string; cancelLabel?: string } = {}): Promise<string | null> {
  current?.resolve(false);
  return new Promise<string | null>((resolve) => {
    current = {
      message,
      confirmLabel: opts.confirmLabel ?? 'OK',
      cancelLabel: opts.cancelLabel ?? 'Abbrechen',
      danger: false,
      input: { initial },
      resolve: (v) => resolve(typeof v === 'string' ? v : null),
    };
    listeners.forEach((l) => l());
  });
}

export function alertDialog(message: string) {
  return show({ message, confirmLabel: 'OK', cancelLabel: null, danger: false }).then(() => undefined);
}

/** Einmal im Layout einbinden. */
export function DialogHost() {
  const req = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const textId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  useEffect(() => setText(req?.input?.initial ?? ''), [req]);
  const submit = () => (req?.input ? close(text.trim()) : close(true));

  // Fokus-Falle; bei Löschen & Co. startet der Fokus auf „Abbrechen“, damit Enter nichts Zerstörerisches auslöst
  // (außer mit `preselect`).
  useFocusTrap(dialogRef, !!req, () => (req?.input ? inputRef.current : null) ?? (req?.danger && !req.preselect ? cancelRef.current : null) ?? confirmRef.current ?? cancelRef.current, req);

  useEffect(() => {
    if (!req) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && isTopDialog(dialogRef.current)) {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [req]);

  return (
    <AnimatePresence>
      {req && (
        <motion.div className="dialog-backdrop" onMouseDown={() => close(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div
            ref={dialogRef}
            className="dialog"
            role="alertdialog"
            aria-modal="true"
            aria-label={req.cancelLabel ? 'Bestätigung' : 'Hinweis'}
            aria-describedby={textId}
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.35 }}
          >
            <p id={textId} style={{ whiteSpace: 'pre-line' }}>{req.message}</p>
            {req.input && (
              <input
                ref={inputRef}
                className="b-pop-input dialog-input"
                value={text}
                aria-labelledby={textId}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (text.trim()) submit();
                  }
                }}
              />
            )}
            <div className={`dialog-actions${req.choices ? ' dialog-choices' : ''}`}>
              {req.choices?.map((c) => (
                <button key={c.value} type="button" className={`b-btn ${c.danger ? 'b-btn-danger' : 'b-btn-primary'}`} onClick={() => close(c.value)}>
                  {c.label}
                </button>
              ))}
              {req.cancelLabel && (
                <button ref={cancelRef} type="button" className="b-btn" onClick={() => close(false)}>
                  {req.cancelLabel}
                </button>
              )}
              {!req.choices && (
                <button
                  ref={confirmRef}
                  type="button"
                  className={`b-btn ${req.danger ? 'b-btn-danger' : 'b-btn-primary'}`}
                  disabled={!!req.input && !text.trim()}
                  onClick={submit}
                >
                  {req.confirmLabel}
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
