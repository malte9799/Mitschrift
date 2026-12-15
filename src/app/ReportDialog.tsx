import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/ui/Icon';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { isTauri } from '@/platform';
import { openExternal } from '@/platform/openExternal';
import { version as APP_VERSION } from '../../package.json';
import '@/styles/report.css';

/**
 * „Fehler melden“: Text hier schreiben, dann öffnet sich ein vorausgefülltes GitHub-Issue, das man dort nur noch
 * absendet. Ohne Token oder Server in der App – gesendet wird erst auf GitHub, mit dem eigenen Konto.
 */

const ISSUES_URL = 'https://github.com/malte9799/Mitschrift/issues/new';
/** GitHub schneidet zu lange Adressen ab – Text vorher kürzen. */
const MAX_BODY = 6000;

type Kind = 'bug' | 'idea';
const KINDS: { id: Kind; label: string; icon: 'bug' | 'sparkle'; title: string; text: string }[] = [
  { id: 'bug', label: 'Fehler', icon: 'bug', title: 'Was ist passiert?', text: 'Was hast du gemacht, was ist passiert, und was hättest du erwartet?' },
  { id: 'idea', label: 'Idee', icon: 'sparkle', title: 'Was wünschst du dir?', text: 'Was fehlt dir, und wofür würdest du es nutzen?' },
];

// ---------- Öffnen von überall (Knopf, Hilfe-Menü) ----------

let open = false;
const listeners = new Set<() => void>();
export function openReportDialog() {
  open = true;
  listeners.forEach((l) => l());
}
function closeReportDialog() {
  open = false;
  listeners.forEach((l) => l());
}
function useReportOpen() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}

/** Knopf links in der Fußzeile der Seitenleiste. */
export function ReportButton() {
  return (
    <button type="button" className="report-btn" onClick={openReportDialog} aria-haspopup="dialog" title="Fehler melden oder Idee vorschlagen" aria-label="Fehler melden">
      <Icon name="bug" />
    </button>
  );
}

/** Einmal im Layout einbinden. */
export function ReportDialogHost() {
  const isOpen = useReportOpen();
  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div className="dialog-backdrop" onMouseDown={closeReportDialog} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <ReportPanel onClose={closeReportDialog} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

// ---------- Systeminfo ----------

function systemName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return 'iOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'macOS';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return 'unbekannt';
}

function browserName(): string {
  const ua = navigator.userAgent;
  const m = ua.match(/(Edg|Firefox|Chrome|Version)\/(\d+)/);
  if (!m) return 'unbekannt';
  const name = m[1] === 'Edg' ? 'Edge' : m[1] === 'Version' ? 'Safari' : m[1];
  return `${name} ${m[2]}`;
}

function systemInfo(): string {
  const how = isTauri ? 'Desktop-App' : window.matchMedia('(display-mode: standalone)').matches ? 'Web-App (installiert)' : 'Web-App im Browser';
  return [
    `- Version: ${APP_VERSION}`,
    `- ${how} auf ${systemName()}`,
    ...(isTauri ? [] : [`- Browser: ${browserName()}`]),
    `- Fenster: ${window.innerWidth}×${window.innerHeight}`,
  ].join('\n');
}

// ---------- Dialog ----------

function ReportPanel({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<Kind>('bug');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [withInfo, setWithInfo] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  useFocusTrap(ref, true, () => titleRef.current);
  const meta = KINDS.find((k) => k.id === kind)!;
  const info = systemInfo();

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

  function body() {
    let main = text.trim() || '_(keine Beschreibung)_';
    if (main.length > MAX_BODY) main = `${main.slice(0, MAX_BODY)}\n\n_(gekürzt)_`;
    return withInfo ? `${main}\n\n---\n**System**\n${info}` : main;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    const params = new URLSearchParams({
      title: `${kind === 'bug' ? '[Fehler]' : '[Idee]'} ${title.trim()}`,
      body: body(),
      labels: kind === 'bug' ? 'bug' : 'enhancement',
    });
    void openExternal(`${ISSUES_URL}?${params}`);
    setTitle('');
    setText('');
    onClose();
  }

  return (
    <motion.div
      ref={ref}
      className="report-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-title"
      onMouseDown={(e) => e.stopPropagation()}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: 'spring', bounce: 0.2, duration: 0.35 }}
    >
      <header className="report-head">
        <h2 id="report-title">Feedback geben</h2>
        <button type="button" className="report-close" onClick={onClose} aria-label="Schließen">
          <Icon name="x" />
        </button>
      </header>

      <form className="report-body" onSubmit={submit}>
        <div className="report-kinds" role="radiogroup" aria-label="Art">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              role="radio"
              aria-checked={kind === k.id}
              className={`report-kind${kind === k.id ? ' is-on' : ''}`}
              onClick={() => setKind(k.id)}
            >
              <Icon name={k.icon} />
              {k.label}
            </button>
          ))}
        </div>

        <label className="report-field">
          <span>{meta.title}</span>
          <input
            ref={titleRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === 'bug' ? 'z. B. Tabelle springt beim Einfügen nach oben' : 'z. B. Notizen als PDF exportieren'}
            maxLength={140}
            required
          />
        </label>

        <label className="report-field">
          <span>Details</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={meta.text} rows={6} />
        </label>

        <label className="report-check">
          <input type="checkbox" checked={withInfo} onChange={(e) => setWithInfo(e.target.checked)} />
          <span>
            Version und System mitschicken
            <small>{info.replace(/^- /gm, '').split('\n').join(' · ')}</small>
          </span>
        </label>

        <p className="report-note">
          Es öffnet sich GitHub mit deinem Text. Dort prüfst du ihn und schickst ihn ab – dafür brauchst du ein kostenloses GitHub-Konto.
        </p>

        <div className="report-actions">
          <button type="button" className="b-btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="b-btn b-btn-primary" disabled={!title.trim()}>
            Auf GitHub öffnen
            <Icon name="external" />
          </button>
        </div>
      </form>
    </motion.div>
  );
}
