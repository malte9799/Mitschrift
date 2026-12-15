import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { INBOX_TITLE, OPEN_CAPTURE_EVENT, capture, type CaptureTarget } from './capture';
import { noteHref } from './noteLinks';

const TARGET_KEY = 'mitschrift.captureTarget';

/** Einmal im Layout einbinden: kleiner Dialog, der einen Gedanken sofort in Eingang oder Tagesnotiz ablegt. */
export function CaptureDialogHost() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [target, setTarget] = useState<CaptureTarget>(() => (localStorage.getItem(TARGET_KEY) === 'daily' ? 'daily' : 'inbox'));
  const [done, setDone] = useState<{ id: string; title: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onOpen = () => {
      setText('');
      setDone(null);
      setOpen(true);
    };
    window.addEventListener(OPEN_CAPTURE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_CAPTURE_EVENT, onOpen);
  }, []);

  useFocusTrap(formRef, open, () => areaRef.current);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopDialog(formRef.current)) {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  function pick(t: CaptureTarget) {
    setTarget(t);
    try {
      localStorage.setItem(TARGET_KEY, t);
    } catch {
      /* nur Komfort */
    }
    areaRef.current?.focus();
  }

  async function save(again: boolean) {
    if (!text.trim()) return;
    const note = await capture(text, target);
    if (!note) return;
    if (again) {
      // Weiter erfassen: Feld leeren, kurz bestätigen.
      setText('');
      setDone({ id: note.id, title: note.title });
      areaRef.current?.focus();
    } else setOpen(false);
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="dialog-backdrop" onMouseDown={() => setOpen(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.form
            ref={formRef}
            className="dialog capture-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Schnellerfassung"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void save(false);
            }}
            initial={{ opacity: 0, scale: 0.94, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.3 }}
          >
            <h2>Schnellerfassung</h2>
            <textarea
              ref={areaRef}
              className="capture-text"
              rows={5}
              value={text}
              placeholder={'Gedanke, Link oder Aufgabe …\n[] Aufgabe mit Kästchen'}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void save(e.shiftKey);
                }
              }}
            />
            <div className="capture-target" role="radiogroup" aria-label="Ablegen in">
              <button type="button" role="radio" aria-checked={target === 'inbox'} className={target === 'inbox' ? 'is-on' : ''} onClick={() => pick('inbox')}>
                {INBOX_TITLE}
              </button>
              <button type="button" role="radio" aria-checked={target === 'daily'} className={target === 'daily' ? 'is-on' : ''} onClick={() => pick('daily')}>
                Tagesnotiz
              </button>
              {done && (
                <button
                  type="button"
                  className="capture-done"
                  onClick={() => {
                    setOpen(false);
                    navigate(noteHref(done.id));
                  }}
                >
                  ✓ Abgelegt in „{done.title}“ – öffnen
                </button>
              )}
            </div>
            <div className="dialog-actions">
              <button type="button" className="b-btn" onClick={() => setOpen(false)}>
                Schließen
              </button>
              <button type="button" className="b-btn" disabled={!text.trim()} onClick={() => void save(true)} title="⇧⌘↩">
                Ablegen & weiter
              </button>
              <button type="submit" className="b-btn b-btn-primary" disabled={!text.trim()} title="⌘↩">
                Ablegen
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
