import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Icon, type IconName } from '@/ui/Icon';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { promptPwaInstall, pwaHint, usePwaState } from './pwaInstall';
import { RELEASES_URL, downloadsFor, useLatestRelease, type DesktopPlatform } from './releases';
import '@/styles/install.css';

type Choice = DesktopPlatform | 'web';

const CHOICES: { id: Choice; label: string; icon: IconName }[] = [
  { id: 'mac', label: 'macOS', icon: 'laptop' },
  { id: 'windows', label: 'Windows', icon: 'windowsLogo' },
  { id: 'linux', label: 'Linux', icon: 'terminal' },
  { id: 'web', label: 'Web-App', icon: 'globe' },
];

/** Telefon oder Tablet? Dort gibt es nur die Web-App. */
function isMobile() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Android/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
}

/** Das System, auf dem die Seite gerade läuft – vorausgewählt im Dialog. */
function detectChoice(): Choice {
  if (isMobile()) return 'web';
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = `${nav.userAgentData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent}`;
  if (/Mac/i.test(p)) return 'mac';
  if (/Win/i.test(p)) return 'windows';
  if (/CrOS/i.test(p)) return 'web';
  if (/Linux|X11/i.test(p)) return 'linux';
  return 'web';
}

const mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_048_576))} MB`;

/** „App installieren“ in der Fußzeile der Seitenleiste. Öffnet die Auswahl Desktop-App / Web-App; in der installierten App unsichtbar. */
export function InstallButton() {
  const pwa = usePwaState();
  const [open, setOpen] = useState(false);
  if (pwa === 'installed') return null;
  return (
    <div className="install">
      <button type="button" className="install-btn" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Icon name="download" className="install-ico" />
        <span>App installieren</span>
      </button>
      <InstallDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

function InstallDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  // Per Portal an <body>, damit die Seitenleiste (Transform, overflow) den Dialog nicht beschneidet.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="dialog-backdrop" onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <InstallPanel onClose={onClose} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function InstallPanel({ onClose }: { onClose: () => void }) {
  const [detected] = useState(detectChoice);
  const [choice, setChoice] = useState<Choice>(detected);
  const mobile = useState(isMobile)[0];
  const ref = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Partial<Record<Choice, HTMLButtonElement | null>>>({});
  useFocusTrap(ref, true, () => tabRefs.current[choice]);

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

  // Pfeiltasten wechseln zwischen den Systemen (wie bei Tabs üblich).
  function onTabKey(e: React.KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = CHOICES.findIndex((c) => c.id === choice);
    const next = CHOICES[(i + (e.key === 'ArrowRight' ? 1 : -1) + CHOICES.length) % CHOICES.length].id;
    setChoice(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <motion.div
      ref={ref}
      className="install-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-title"
      onMouseDown={(e) => e.stopPropagation()}
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ type: 'spring', bounce: 0.2, duration: 0.35 }}
    >
      <header className="install-head">
        <h2 id="install-title">Mitschrift installieren</h2>
        <button type="button" className="install-close" onClick={onClose} aria-label="Schließen">
          <Icon name="x" />
        </button>
      </header>

      <div className="install-tabs" role="tablist" aria-label="System">
        {CHOICES.map((c) => (
          <button
            key={c.id}
            ref={(el) => (tabRefs.current[c.id] = el)}
            type="button"
            role="tab"
            id={`install-tab-${c.id}`}
            aria-selected={choice === c.id}
            aria-controls="install-panel"
            tabIndex={choice === c.id ? 0 : -1}
            className="install-tab"
            onClick={() => setChoice(c.id)}
            onKeyDown={onTabKey}
          >
            <Icon name={c.icon} />
            <span>{c.label}</span>
            {c.id === detected && <span className="install-tab-you">Dein System</span>}
          </button>
        ))}
      </div>

      <div className="install-body" role="tabpanel" id="install-panel" aria-labelledby={`install-tab-${choice}`}>
        {choice === 'web' ? <WebPanel mobile={mobile} /> : <DesktopPanel platform={choice} mobile={mobile} />}
      </div>
    </motion.div>
  );
}

const DESKTOP_INFO: Record<DesktopPlatform, { intro: string; hint: string }> = {
  mac: {
    intro: 'Eigenes Programm mit der Menüleiste von macOS. Läuft auf Apple Silicon und Intel.',
    hint: 'Die App ist nicht von Apple beglaubigt. Beim ersten Start im Finder mit Rechtsklick → „Öffnen“ starten.',
  },
  windows: {
    intro: 'Eigenes Programm im Startmenü, für Windows 10 und 11.',
    hint: 'Zeigt Windows eine SmartScreen-Warnung, auf „Weitere Informationen“ → „Trotzdem ausführen“ klicken.',
  },
  linux: {
    intro: 'Als AppImage (läuft überall) oder als Paket für deine Distribution.',
    hint: 'Das AppImage vor dem Start ausführbar machen: Rechtsklick → Eigenschaften, oder chmod +x.',
  },
};

function DesktopPanel({ platform, mobile }: { platform: DesktopPlatform; mobile: boolean }) {
  const release = useLatestRelease(true);
  const files = downloadsFor(release ?? null, platform);
  const [main, ...more] = files;
  const info = DESKTOP_INFO[platform];

  return (
    <>
      <p className="install-intro">{info.intro}</p>
      <ul className="install-perks">
        <li>Notizen als Dateien in einem Ordner deiner Wahl, auch in iCloud, OneDrive oder Dropbox</li>
        <li>Funktioniert komplett offline</li>
      </ul>
      {mobile && <p className="install-note">Diese Version ist für einen Computer. Auf diesem Gerät nimm die Web-App.</p>}
      <div className="install-actions">
        {release === undefined ? (
          <span className="install-loading">Suche die neueste Version …</span>
        ) : main ? (
          <>
            <a className="b-btn b-btn-primary install-main" href={main.url} download>
              <Icon name="download" />
              {main.label}
            </a>
            <span className="install-meta">
              Version {release?.version} · {mb(main.size)}
            </span>
          </>
        ) : (
          <a className="b-btn b-btn-primary install-main" href={RELEASES_URL} target="_blank" rel="noreferrer">
            <Icon name="external" />
            Zu den Downloads
          </a>
        )}
      </div>
      {more.length > 0 && (
        <p className="install-more">
          Andere Formate:{' '}
          {more.map((f, i) => (
            <span key={f.name}>
              {i > 0 && ' · '}
              <a href={f.url} download>
                {f.label}
              </a>
            </span>
          ))}
        </p>
      )}
      <p className="install-hint">{info.hint}</p>
    </>
  );
}

function WebPanel({ mobile }: { mobile: boolean }) {
  const pwa = usePwaState();
  const [hint] = useState(pwaHint);
  return (
    <>
      <p className="install-intro">
        Mitschrift direkt aus dem Browser installieren – ohne Download, sie aktualisiert sich von selbst.
        {mobile ? ' So bekommst du Mitschrift auf iPhone, iPad und Android.' : ''}
      </p>
      <ul className="install-perks">
        <li>Eigenes Fenster und Symbol im Dock bzw. auf dem Home-Bildschirm</li>
        <li>Funktioniert auch offline</li>
        <li>Notizen liegen im Browser-Speicher; einen Ordner wählen geht nur in Chrome und Edge am Computer</li>
      </ul>
      <div className="install-actions">
        {pwa === 'prompt' ? (
          <button type="button" className="b-btn b-btn-primary install-main" onClick={() => void promptPwaInstall()}>
            <Icon name="download" />
            Als Web-App installieren
          </button>
        ) : (
          <p className="install-steps">{hint}</p>
        )}
      </div>
    </>
  );
}
