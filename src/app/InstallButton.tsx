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
            title={c.id === detected ? 'Dein System' : undefined}
          >
            <Icon name={c.icon} />
            <span>{c.label}</span>
            {c.id === detected && <span className="install-tab-you" />}
          </button>
        ))}
      </div>

      <div className="install-body" role="tabpanel" id="install-panel" aria-labelledby={`install-tab-${choice}`}>
        <InstallArt choice={choice} />
        <div className="install-content">{choice === 'web' ? <WebPanel mobile={mobile} /> : <DesktopPanel platform={choice} mobile={mobile} />}</div>
      </div>
    </motion.div>
  );
}

/** Kleines Fenster in der Art des Systems, darin Mitschrift in den Farben des aktuellen Designs. */
function InstallArt({ choice }: { choice: Choice }) {
  const app = (x: number, y: number, w: number, h: number) => (
    <>
      <rect x={x} y={y} width={w * 0.3} height={h} className="ia-side" />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={x + 8} y={y + 10 + i * 11} width={w * 0.3 - 16 - (i % 2) * 8} height="4" rx="2" className={i === 1 ? 'ia-accent' : 'ia-line'} />
      ))}
      <rect x={x + w * 0.3 + 14} y={y + 12} width={w * 0.4} height="7" rx="3.5" className="ia-ink" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x={x + w * 0.3 + 14} y={y + 28 + i * 10} width={w * (0.55 - i * 0.08)} height="4" rx="2" className="ia-line" />
      ))}
      <rect x={x + w * 0.3 + 14} y={y + 62} width={w * 0.5} height={h - 74} rx="5" className="ia-card" />
      <rect x={x + w * 0.3 + 22} y={y + 70} width={w * 0.22} height="4" rx="2" className="ia-accent" />
      <rect x={x + w * 0.3 + 22} y={y + 80} width={w * 0.32} height="4" rx="2" className="ia-line" />
    </>
  );
  return (
    <div className="install-art" aria-hidden="true">
      <AnimatePresence mode="wait" initial={false}>
        <motion.svg key={choice} viewBox="0 0 240 170" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.18 }}>
          {choice === 'web' ? (
            <>
              <rect x="14" y="22" width="190" height="128" rx="9" className="ia-frame" />
              <rect x="14" y="22" width="190" height="22" rx="9" className="ia-bar" />
              <rect x="48" y="28" width="110" height="10" rx="5" className="ia-url" />
              <circle cx="56" cy="33" r="2.2" className="ia-accent" />
              <rect x="62" y="31.5" width="48" height="3" rx="1.5" className="ia-line" />
              <circle cx="25" cy="33" r="2.5" className="ia-dot" />
              <circle cx="34" cy="33" r="2.5" className="ia-dot" />
              <svg x="14" y="44" width="190" height="106" overflow="hidden">{app(0, 0, 190, 106)}</svg>
              <rect x="170" y="74" width="56" height="86" rx="10" className="ia-frame ia-phone" />
              <rect x="178" y="86" width="40" height="5" rx="2.5" className="ia-ink" />
              {[0, 1, 2, 3].map((i) => (
                <rect key={i} x="178" y={98 + i * 9} width={36 - (i % 2) * 10} height="3.5" rx="1.75" className={i === 0 ? 'ia-accent' : 'ia-line'} />
              ))}
              <rect x="190" y="152" width="16" height="2.5" rx="1.25" className="ia-line" />
            </>
          ) : (
            <>
              <rect x="20" y="20" width="200" height="132" rx={choice === 'mac' ? 10 : 6} className="ia-frame" />
              <rect x="20" y="20" width="200" height="20" rx={choice === 'mac' ? 10 : 6} className="ia-bar" />
              {choice === 'mac' ? (
                <>
                  <circle cx="32" cy="30" r="3.2" fill="#FF5F57" />
                  <circle cx="42" cy="30" r="3.2" fill="#FEBC2E" />
                  <circle cx="52" cy="30" r="3.2" fill="#28C840" />
                </>
              ) : choice === 'windows' ? (
                <g className="ia-ctl">
                  <path d="M181 30h7" />
                  <rect x="194" y="26.5" width="7" height="7" rx="1" />
                  <path d="M207 27l6 6M213 27l-6 6" />
                </g>
              ) : (
                <>
                  <circle cx="196" cy="30" r="3.4" className="ia-dot" />
                  <circle cx="207" cy="30" r="3.4" className="ia-accent" />
                </>
              )}
              <svg x="20" y="40" width="200" height="112" overflow="hidden">{app(0, 0, 200, 112)}</svg>
            </>
          )}
        </motion.svg>
      </AnimatePresence>
    </div>
  );
}

const DESKTOP_INFO: Record<DesktopPlatform, { title: string; intro: string; folder: string; hint: string }> = {
  mac: {
    title: 'Mitschrift für Mac',
    intro: 'Ein eigenes Programm mit der Menüleiste von macOS, für Apple Silicon und Intel.',
    folder: 'Notizen als Dateien in einem Ordner deiner Wahl, auch in iCloud Drive',
    hint: 'Beim ersten Start im Finder mit Rechtsklick auf Mitschrift → „Öffnen“. Die App ist noch nicht von Apple beglaubigt.',
  },
  windows: {
    title: 'Mitschrift für Windows',
    intro: 'Ein eigenes Programm im Startmenü, für Windows 10 und 11.',
    folder: 'Notizen als Dateien in einem Ordner deiner Wahl, auch in OneDrive',
    hint: 'Zeigt Windows eine SmartScreen-Warnung, auf „Weitere Informationen“ → „Trotzdem ausführen“ klicken.',
  },
  linux: {
    title: 'Mitschrift für Linux',
    intro: 'Als AppImage für fast jede Distribution oder als Paket für Debian, Ubuntu und Fedora.',
    folder: 'Notizen als Dateien in einem Ordner deiner Wahl',
    hint: 'Das AppImage vor dem ersten Start ausführbar machen: Rechtsklick → Eigenschaften oder chmod +x.',
  },
};

function Perks({ items }: { items: [IconName, string][] }) {
  return (
    <ul className="install-perks">
      {items.map(([icon, text]) => (
        <li key={text}>
          <Icon name={icon} />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

function DesktopPanel({ platform, mobile }: { platform: DesktopPlatform; mobile: boolean }) {
  const release = useLatestRelease(true);
  const files = downloadsFor(release ?? null, platform);
  const [main, ...more] = files;
  const info = DESKTOP_INFO[platform];

  return (
    <>
      <h3 className="install-title">{info.title}</h3>
      <p className="install-intro">{info.intro}</p>
      <Perks
        items={[
          ['folder', info.folder],
          ['wifiOff', 'Läuft komplett ohne Internet'],
          ['sync', 'Meldet neue Versionen von selbst'],
        ]}
      />
      {mobile && <p className="install-note">Diese Version ist für einen Computer. Auf diesem Gerät nimm die Web-App.</p>}
      <div className="install-actions">
        {release === undefined ? (
          <span className="install-loading">Suche die neueste Version …</span>
        ) : main ? (
          <>
            <a className="b-btn b-btn-primary install-main" href={main.url} download>
              <Icon name="download" />
              Herunterladen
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
          Auch als{' '}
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
      <p className="install-hint">
        <Icon name="info" />
        <span>{info.hint}</span>
      </p>
    </>
  );
}

function WebPanel({ mobile }: { mobile: boolean }) {
  const pwa = usePwaState();
  const [hint] = useState(pwaHint);
  return (
    <>
      <h3 className="install-title">Mitschrift als Web-App</h3>
      <p className="install-intro">
        Direkt aus dem Browser installiert, ohne Download, und immer auf dem neuesten Stand.
        {mobile ? ' So kommt Mitschrift auf iPhone, iPad und Android.' : ''}
      </p>
      <Perks
        items={[
          ['laptop', 'Eigenes Fenster und Symbol im Dock oder auf dem Home-Bildschirm'],
          ['wifiOff', 'Funktioniert auch offline'],
          ['folder', 'Notizen im Browser-Speicher; einen Ordner wählen geht am Computer in Chrome und Edge'],
        ]}
      />
      <div className="install-actions">
        {pwa === 'prompt' ? (
          <button type="button" className="b-btn b-btn-primary install-main" onClick={() => void promptPwaInstall()}>
            <Icon name="download" />
            Installieren
          </button>
        ) : (
          <p className="install-steps">{hint}</p>
        )}
      </div>
    </>
  );
}
