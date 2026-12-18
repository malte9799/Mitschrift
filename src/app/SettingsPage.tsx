import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Navigate, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { themeMeta, useTheme, type Theme } from './theme';
import { codeThemeMeta, useCodeTheme, type CodeTheme } from './codeTheme';
import { ZOOM_STEPS, setZoom, useDocZoom } from './docZoom';
import { setHighlight, useHighlight } from '@/glossary/store';
import { blinkCaret } from '@/editor/caretBlink';
import { ACCENTS, CARET_STYLES, setPrefs, type CaretStyle, DOC_FONTS, FONT_SIZES, LINE_HEIGHTS, PAGE_WIDTHS, resetPrefs, setPref, usePrefs, type DocFont, type FontSize, type LineHeight, type PageWidth } from './prefs';
import { getFocus, subscribeFocus, toggleFocusDim, toggleFocusTypewriter } from './focusMode';
import { loadLearnPrefs, saveLearnPrefs, type LearnPrefs } from '@/learn/store';
import { TRASH_DAYS } from './actions';
import { checkForUpdates, releaseNotesUrl } from './appUpdate';
import { lastBackupAt } from '@/storage/backup';
import { requestPersistence, storageStatus, type StorageStatus } from '@/storage/persist';
import { BillingSettings, DeleteAccountButton, DevicesSettings, EmailSetting, EncryptionAction, NameSetting, PasskeySettings, SignInOutButton, SignInPasskeySettings, encryptionText, openKeyDialog, useBilling, useKeyState, useSession } from '@/account';
import { describeBilling } from '@/account/billing';
import { SpacesSettings } from './SpacesSettings';
import { LegalLinks } from '@/legal/LegalLinks';
import { betaEnabled } from '@/sync/beta';
import { SyncSettings } from './SyncSettings';
import { SyncSwitch } from './SyncSwitch';
import { folderSupported, useVaultState } from '@/storage/vault';
import { builtinStorageName, isTauri } from '@/platform';
import { Icon } from '@/ui/Icon';
import { formatShortcut } from '@/ui/shortcut';
import { version as APP_VERSION } from '../../package.json';
import { useIsMobile } from '@/hooks/useMedia';
import { NAV, visibleNav, SIDE_OVERLAY_QUERY, getSettingsActions, lastSection, sectionFromSlug, setLastSection, setSettingsQuery, settingsPath, settingsReturn, useSettingsQuery, type SectionId, type SettingsActions } from './settingsNav';
import { useMedia } from '@/hooks/useMedia';
import { VaultImageSetting, VaultNameSetting } from './VaultSettings';
import { FilesView } from './FilesView';
import { TrashView } from './TrashView';
import { VaultManager } from './VaultManager';
import type { LayoutContext } from './AppLayout';
import type { ConnectorEntry } from '@/connectors/settings';

/** Menü-Aktionen plus Navigation innerhalb der App. */
type Actions = SettingsActions & { openRoute: (path: string) => void };

const SECTION_LABEL = Object.fromEntries(NAV.flat().map((i) => [i.id, i.label])) as Record<SectionId, string>;
/** Ein Satz unter der Bereichsüberschrift. */
const SECTION_INTRO: Record<SectionId, string> = {
  vault: 'Bild, Name, Speicherort und Backup des offenen Vaults.',
  vaultSync: 'Den Vault Ende-zu-Ende-verschlüsselt zwischen deinen Geräten abgleichen.',
  general: 'Zoom, Leisten und der Einstieg.',
  writing: 'Wie Text in Notizen aussieht und sich schreibt.',
  learning: 'Wie oft und wie viel du wiederholst.',
  appearance: 'Design, Farben und der Cursor.',
  connectors: 'KI-Agenten und andere Programme an deine Notizen anschließen.',
  files: 'Alle Bilder, PDFs und Anhänge: ansehen, herunterladen, aufräumen.',
  trash: `Gelöschte Notizen bleiben ${TRASH_DAYS} Tage hier und lassen sich wiederherstellen.`,
  vaults: 'Weitere Vaults anlegen, öffnen, umbenennen oder entfernen.',
  account: 'Profil, Abo, Sicherheit und Geräte.',
  shortcuts: 'Alle Tastenkürzel auf einen Blick.',
  about: 'Version, Handbuch und Rechtliches.',
};

interface Entry {
  section: SectionId;
  /** Zwischenüberschrift innerhalb des Bereichs. */
  group: string;
  title: string;
  hint?: string;
  keywords?: string;
  control?: ReactNode;
  /** Bedienelement unter dem Text statt daneben (z. B. Kacheln). */
  wide?: boolean;
  /** Nur das Bedienelement, ohne Titel und Hinweis (eingebettete Ansichten wie Dateien oder Papierkorb). */
  bare?: boolean;
}

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Allgemein',
    items: [
      ['Suchen & Befehle', '⌘K'],
      ['Einstellungen', '⌘,'],
      ['Dokumente durchsuchen', '⌘F'],
      ['Seitenleiste ein-/ausblenden', '⌘B'],
      ['Block-Leiste ein-/ausblenden', '⇧⌘B'],
      ['Dokument vergrößern / verkleinern', '⌘+ / ⌘−'],
      ['Originalgröße', '⌘0'],
    ],
  },
  {
    group: 'Notizen',
    items: [
      ['Neue Notiz', '⌥⌘N'],
      ['Neue Unterseite', '⇧⌥⌘N'],
      ['Tagesnotiz öffnen', '⌥⌘T'],
      ['Schnellerfassung', '⌥⌘J'],
      ['Auswahl sperren (Änderungen markieren)', '⌥⌘L'],
      ['Karten wiederholen', '⌃⌘R'],
      ['Als Begriff ins Glossar', '⇧⌘G'],
      ['Bearbeitungsmodus', '⌃⌘E'],
      ['Lernmodus', '⌃⌘L'],
      ['Präsentieren', '⌥⌘P'],
      ['Ab aktueller Stelle präsentieren', '⇧⌥⌘P'],
      ['Drucken', '⌘P'],
    ],
  },
  {
    group: 'Ansichten',
    items: [
      ['Übersicht', '⌃⌘H'],
      ['Graph-Ansicht', '⌃⌘G'],
      ['Glossar', '⌃⌘B'],
      ['Kalender', '⌃⌘K'],
      ['Vollbild', '⌃⌘F'],
    ],
  },
];

function formatBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}


/** Zuletzt besuchten Bereich merken, solange die App offen ist. */

/** Vorschaufarben der Designs (Papier, Schrift, Akzent), wie in tokens.css. */
const THEME_SWATCH: Partial<Record<Theme, [string, string, string]>> = {
  light: ['#FAFAF9', '#1C1C1E', '#5B5BD6'],
  dark: ['#121214', '#F2F2F3', '#9B9BFF'],
  mist: ['#F4F5F6', '#20232A', '#3E63DD'],
  linen: ['#FAF7F2', '#2A251E', '#B9722F'],
  sepia: ['#F6EFE1', '#3A2E20', '#A8702C'],
  graphite: ['#161616', '#EDEDED', '#8C8CF0'],
  slate: ['#0E1520', '#E4EBF5', '#5FA8E0'],
  midnight: ['#12131F', '#E7E8F5', '#8A93F5'],
};

/** Kleines Fenster in den Farben eines Designs; „Automatisch“ halb hell, halb dunkel. */
function ThemeThumb({ theme }: { theme: Theme }) {
  const one = (t: Theme) => {
    const [paper, ink, accent] = THEME_SWATCH[t]!;
    return (
      <span className="st-thumb-half" style={{ background: paper, color: ink }}>
        <i style={{ background: accent }} />
        <b />
        <b />
      </span>
    );
  };
  return <span className="st-thumb">{theme === 'system' ? [one('light'), one('dark')].map((x, i) => <span key={i} className="st-thumb-split">{x}</span>) : one(theme)}</span>;
}

/** Auswahl als Kacheln mit Vorschau (Design, Palette, Schrift). */
function Tiles<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: { value: T; label: string; preview: ReactNode }[]; onPick: (v: T) => void }) {
  return (
    <div className="st-tiles" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="st-tile" onClick={() => onPick(o.value)}>
          {o.preview}
          <span className="st-tile-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

const BASE_THEMES: Theme[] = ['light', 'dark', 'system'];
const PALETTES = themeMeta.filter((t) => !BASE_THEMES.includes(t.value));
const norm = (t: string) => t.toLowerCase();

/** So blinkt der Cursor mit den aktuellen Werten. */
function CaretPreview() {
  const prefs = usePrefs();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const blink = blinkCaret(ref.current!, prefs);
    return blink.stop;
  }, [prefs]);
  return (
    <span className="c-caret-preview" aria-hidden="true">
      Text
      <span ref={ref} />
    </span>
  );
}

/**
 * Blinken als ein Regler mit zwei Griffen auf einem Blink-Takt: links endet die sichtbare Phase,
 * rechts beginnt der nächste Takt. Liegen beide übereinander, blinkt der Cursor nicht.
 */
const BLINK_MAX = 3000;
function BlinkSlider() {
  const { caretOn, caretOff } = usePrefs();
  const end = caretOn + caretOff;
  const pct = (v: number) => `${(v / BLINK_MAX) * 100}%`;
  const setOn = (v: number) => {
    const on = Math.max(100, Math.min(1500, v, end));
    setPrefs({ caretOn: on, caretOff: Math.min(1500, end - on) });
  };
  const setEnd = (v: number) => setPrefs({ caretOff: Math.max(0, Math.min(1500, v - caretOn)) });
  return (
    <span className="st-blink">
      <span className="st-dual" style={{ ['--a' as string]: pct(caretOn), ['--b' as string]: pct(end) }}>
        <span className="st-dual-track" aria-hidden="true" />
        <input type="range" min={0} max={BLINK_MAX} step={10} value={caretOn} onChange={(e) => setOn(Number(e.target.value))} aria-label="Sichtbar" aria-valuetext={`${caretOn} ms sichtbar`} />
        <input type="range" min={0} max={BLINK_MAX} step={10} value={end} onChange={(e) => setEnd(Number(e.target.value))} aria-label="Unsichtbar bis" aria-valuetext={`${caretOff} ms unsichtbar`} />
      </span>
      <span className="st-blink-legend">
        <span>
          <i className="is-on" /> {caretOn} ms an
        </span>
        <span>
          <i /> {caretOff ? `${caretOff} ms aus` : 'blinkt nicht'}
        </span>
      </span>
    </span>
  );
}

/** Akzentfarbe: „Palette“ (Standard), Vorgaben und eigener Farbwähler. */
function AccentPicker() {
  const { accent } = usePrefs();
  const custom = !!accent && !ACCENTS.some((a) => a.color.toLowerCase() === accent.toLowerCase());
  return (
    <div className="st-swatches" role="radiogroup" aria-label="Akzentfarbe">
      <button type="button" role="radio" aria-checked={!accent} className="st-swatch is-palette" title="Wie die Farbpalette" onClick={() => setPref('accent', '')}>
        <span>Auto</span>
      </button>
      {ACCENTS.map((a) => (
        <button key={a.color} type="button" role="radio" aria-checked={accent.toLowerCase() === a.color.toLowerCase()} className="st-swatch" style={{ background: a.color }} title={a.label} aria-label={a.label} onClick={() => setPref('accent', a.color)} />
      ))}
      <label className={`st-swatch is-custom${custom ? ' is-on' : ''}`} title="Eigene Farbe" style={custom ? { background: accent } : undefined}>
        <input type="color" aria-label="Eigene Akzentfarbe" value={accent || '#5B5BD6'} onChange={(e) => setPref('accent', e.target.value)} />
      </label>
    </div>
  );
}

function useEntries(actions: Actions): Entry[] {
  const zoom = useDocZoom();
  const highlight = useHighlight();
  const { theme, setTheme } = useTheme();
  const { theme: codeTheme, setCodeTheme } = useCodeTheme();
  const vault = useVaultState();
  const account = useSession();
  const keyState = useKeyState();
  const billing = useBilling(account.user?.id);
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [denied, setDenied] = useState(false);
  const [connectors, setConnectors] = useState<ConnectorEntry[]>([]);
  useEffect(() => {
    if (isTauri) void import('@/connectors/settings').then((m) => setConnectors(m.connectorEntries));
  }, []);
  useEffect(() => {
    void storageStatus().then(setStatus);
  }, []);
  async function protect() {
    const ok = await requestPersistence();
    setDenied(!ok);
    setStatus(await storageStatus());
  }
  const lastBackup = lastBackupAt();
  const prefs = usePrefs();
  const focus = useSyncExternalStore(subscribeFocus, getFocus);
  const [learn, setLearn] = useState<LearnPrefs>(loadLearnPrefs);
  const updateLearn = (patch: Partial<LearnPrefs>) => {
    const next = { ...learn, ...patch };
    setLearn(next);
    saveLearnPrefs(next);
  };
  const seg = <T extends string>(label: string, value: T, options: Record<T, { label: string }>, set: (v: T) => void) => (
    <div className="mb-seg" role="radiogroup" aria-label={label}>
      {(Object.keys(options) as T[]).map((k) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => set(k)}>
          {options[k].label}
        </button>
      ))}
    </div>
  );
  const toggle = (checked: boolean, set: (v: boolean) => void) => <input type="checkbox" role="switch" checked={checked} onChange={(e) => set(e.target.checked)} />;

  const range = (label: string, value: number, min: number, max: number, step: number, unit: string, set: (v: number) => void) => (
    <span className="mb-range">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => set(Number(e.target.value))} />
      <output>
        {value} {unit}
      </output>
    </span>
  );

  return [
    ...connectors.map((c) => ({ ...c, section: 'connectors' as const })),
    {
      section: 'general',
      group: 'Dokument',
      title: 'Dokument-Zoom',
      hint: 'Vergrößert Notizen und Handbuch, die Leisten bleiben gleich. Auch mit ⌘+ und ⌘−.',
      keywords: 'größe skalieren zoom',
      control: (
        <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
          {ZOOM_STEPS.map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)} %
            </option>
          ))}
        </select>
      ),
    },
    {
      section: 'general',
      group: 'Leisten',
      title: 'Kompakte Notizliste',
      hint: 'In der Seitenleiste nur Titel und Tags, ohne Textvorschau.',
      keywords: 'seitenleiste vorschau liste',
      control: toggle(prefs.compactList, (v) => setPref('compactList', v)),
    },
    ...(isTauri
      ? []
      : [
          {
            section: 'general' as const,
            group: 'Leisten',
            title: 'Menüleiste',
            hint: 'Die Leiste mit Ablage, Bearbeiten, Ansicht … oben im Fenster. Alle Befehle gibt es auch über ⌘K und die Tastenkürzel.',
            keywords: 'menüleiste menü leiste oben ablage bearbeiten ansicht',
            control: toggle(prefs.menuBar, (v) => setPref('menuBar', v)),
          },
        ]),
    {
      section: 'general',
      group: 'Einstieg',
      title: 'Willkommens-Notiz',
      hint: 'Die Einführung vom ersten Start noch einmal öffnen.',
      keywords: 'einführung start hilfe',
      control: (
        <button type="button" className="b-btn" onClick={actions.openWelcome}>
          Öffnen
        </button>
      ),
    },
    {
      section: 'general',
      group: 'Zurücksetzen',
      title: 'Darstellung zurücksetzen',
      hint: 'Zoom, Seitenbreite, Schrift, Akzentfarbe, Cursor, Fokus-Modus und Animationen zurück auf Standard. Notizen bleiben, wie sie sind.',
      keywords: 'standard reset',
      control: (
        <button
          type="button"
          className="b-btn"
          onClick={() => {
            resetPrefs();
            setZoom(1);
            setHighlight(true);
            if (!getFocus().dim) toggleFocusDim();
            if (!getFocus().typewriter) toggleFocusTypewriter();
          }}
        >
          Zurücksetzen
        </button>
      ),
    },
    // ---- Schreiben ----
    {
      section: 'writing',
      group: 'Seite',
      title: 'Seitenbreite',
      hint: 'Wie breit der Text in Notizen und im Handbuch läuft.',
      keywords: 'breite spalte layout',
      control: seg<PageWidth>('Seitenbreite', prefs.pageWidth, PAGE_WIDTHS, (v) => setPref('pageWidth', v)),
    },
    {
      section: 'writing',
      group: 'Schrift',
      title: 'Schriftart',
      hint: 'Gilt für den Text in Notizen, nicht für Menüs und Leisten.',
      keywords: 'font serif sans mono',
      control: (
        <Tiles
          label="Schriftart"
          value={prefs.font}
          options={(Object.keys(DOC_FONTS) as DocFont[]).map((f) => ({ value: f, label: DOC_FONTS[f].label, preview: <span className="st-font" style={{ fontFamily: DOC_FONTS[f].css }}>Aa</span> }))}
          onPick={(v) => setPref('font', v)}
        />
      ),
    },
    {
      section: 'writing',
      group: 'Schrift',
      title: 'Schriftgröße',
      hint: 'Grundgröße des Fließtexts. Der Dokument-Zoom kommt noch dazu.',
      keywords: 'größe text',
      control: seg<FontSize>('Schriftgröße', prefs.fontSize, FONT_SIZES, (v) => setPref('fontSize', v)),
    },
    {
      section: 'writing',
      group: 'Schrift',
      title: 'Zeilenabstand',
      keywords: 'abstand höhe luftig',
      control: seg<LineHeight>('Zeilenabstand', prefs.lineHeight, LINE_HEIGHTS, (v) => setPref('lineHeight', v)),
    },
    {
      section: 'writing',
      group: 'Hilfen',
      title: 'Rechtschreibprüfung',
      hint: 'Unterkringelt Tippfehler, mit der Prüfung deines Systems.',
      keywords: 'tippfehler korrektur spellcheck',
      control: toggle(prefs.spellcheck, (v) => setPref('spellcheck', v)),
    },
    {
      section: 'writing',
      group: 'Hilfen',
      title: 'Begriffe hervorheben',
      hint: 'Unterstreicht Begriffe aus dem Glossar im Text. Ein Klick zeigt die Erklärung.',
      keywords: 'glossar',
      control: <input type="checkbox" role="switch" checked={highlight} onChange={(e) => setHighlight(e.target.checked)} />,
    },
    {
      section: 'writing',
      group: 'Fokus-Modus',
      title: 'Aktuellen Absatz hervorheben',
      hint: 'Im Fokus-Modus tritt alles außer dem Absatz mit dem Cursor zurück.',
      keywords: 'abdunkeln konzentration',
      control: toggle(focus.dim, toggleFocusDim),
    },
    {
      section: 'writing',
      group: 'Fokus-Modus',
      title: 'Schreibmaschinen-Modus',
      hint: 'Im Fokus-Modus bleibt die Zeile mit dem Cursor in der Fenstermitte.',
      keywords: 'typewriter mitte',
      control: toggle(focus.typewriter, toggleFocusTypewriter),
    },
    // ---- Lernen ----
    {
      section: 'learning',
      group: 'Wiederholen',
      title: 'Gewünschte Behaltensquote',
      hint: 'Wie viele Karten du beim Wiederholen noch wissen willst. Höher heißt: öfter wiederholen.',
      keywords: 'fsrs retention abstand karteikarten',
      control: (
        <select value={Math.round(learn.retention * 100)} onChange={(e) => updateLearn({ retention: Number(e.target.value) / 100 })}>
          {[80, 85, 90, 92, 95].map((v) => (
            <option key={v} value={v}>
              {v} %
            </option>
          ))}
        </select>
      ),
    },
    {
      section: 'learning',
      group: 'Wiederholen',
      title: 'Neue Karten pro Tag',
      hint: 'Wie viele noch unbekannte Karten pro Tag dazukommen. 0 stellt neue Karten ab.',
      keywords: 'limit karteikarten',
      control: <input className="mb-settings-number" type="number" min={0} max={200} value={learn.newPerDay} onChange={(e) => updateLearn({ newPerDay: Math.max(0, Math.min(200, Math.round(Number(e.target.value) || 0))) })} />,
    },
    {
      section: 'learning',
      group: 'Lernplan',
      title: 'Lernplan',
      hint: 'Fällige Karten wiederholen und den Plan bis zur Klausur ansehen.',
      keywords: 'lernplan klausur',
      control: (
        <button type="button" className="b-btn" onClick={() => actions.openRoute('/lernen')}>
          Öffnen
        </button>
      ),
    },
    {
      section: 'appearance',
      group: 'Farben',
      title: 'Design',
      hint: 'Hell, dunkel oder wie das System.',
      keywords: 'theme hell dunkel automatisch system',
      wide: true,
      control: (
        <Tiles
          label="Design"
          value={BASE_THEMES.includes(theme) ? theme : ('' as Theme)}
          options={(['light', 'system', 'dark'] as Theme[]).map((t) => ({ value: t, label: themeMeta.find((m) => m.value === t)!.label, preview: <ThemeThumb theme={t} /> }))}
          onPick={setTheme}
        />
      ),
    },
    {
      section: 'appearance',
      group: 'Farben',
      title: 'Farbpalette',
      hint: 'Eigenständige Farbwelten statt Hell/Dunkel, jede mit eigener Akzentfarbe.',
      keywords: 'mist linen sepia graphite slate midnight theme akzent akzentfarbe farbe',
      wide: true,
      control: (
        <Tiles
          label="Farbpalette"
          value={theme}
          options={PALETTES.map((t) => ({ value: t.value, label: t.label, preview: <ThemeThumb theme={t.value} /> }))}
          onPick={setTheme}
        />
      ),
    },
    {
      section: 'appearance',
      group: 'Farben',
      title: 'Akzentfarbe',
      hint: 'Für Auswahl, Links, Schalter und den Cursor. „Auto“ nimmt die Farbe des Designs.',
      keywords: 'akzent farbe orange blau grün rot pink highlight',
      wide: true,
      control: <AccentPicker />,
    },
    {
      section: 'appearance',
      group: 'Farben',
      title: 'Code-Theme',
      hint: 'Farben für Code in Codeblöcken.',
      keywords: 'syntax highlighting farben',
      control: (
        <select value={codeTheme} onChange={(e) => setCodeTheme(e.target.value as CodeTheme)}>
          {codeThemeMeta.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      ),
    },
    {
      section: 'appearance',
      group: 'Bewegung',
      title: 'Animationen reduzieren',
      hint: 'Schaltet Übergänge und Einblend-Effekte ab. Ruhiger und schont den Akku.',
      keywords: 'bewegung motion barrierefreiheit',
      control: toggle(prefs.reduceMotion, (v) => setPref('reduceMotion', v)),
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Vorschau',
      hint: 'So sieht der Cursor in Notizen mit den Werten unten aus.',
      keywords: 'cursor caret schreibmarke',
      control: <CaretPreview />,
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Blinken',
      hint: 'Linker Griff: wie lange der Cursor zu sehen ist. Rechter Griff: wann er wieder erscheint. Übereinander: kein Blinken.',
      keywords: 'cursor caret tempo blinken sichtbar unsichtbar geschwindigkeit an aus',
      control: <BlinkSlider />,
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Übergang',
      keywords: 'cursor caret fade blink überblenden',
      control: seg<CaretStyle>('Cursor-Übergang', prefs.caretStyle, CARET_STYLES, (v) => setPref('caretStyle', v)),
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Farbe',
      hint: prefs.caretColor ? 'Eigene Farbe für den Cursor.' : 'Folgt der Akzentfarbe.',
      keywords: 'cursor caret farbe',
      control: (
        <span className="mb-range">
          <input type="color" aria-label="Cursor-Farbe" value={prefs.caretColor || getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()} onChange={(e) => setPref('caretColor', e.target.value)} />
          {prefs.caretColor && (
            <button type="button" className="b-btn" onClick={() => setPref('caretColor', '')}>
              Zurücksetzen
            </button>
          )}
        </span>
      ),
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Dicke',
      keywords: 'cursor caret breite stärke',
      control: range('Cursor-Dicke', prefs.caretWidth, 1, 6, 0.5, 'px', (v) => setPref('caretWidth', v)),
    },
    // ---- Vault: Speicherort, Backup ----
    {
      section: 'vault',
      group: 'Vault',
      title: 'Bild',
      hint: 'Steht oben in der Seitenleiste statt der Feder. Nur auf diesem Gerät.',
      keywords: 'bild icon logo symbol foto vault',
      control: <VaultImageSetting />,
    },
    {
      section: 'vault',
      group: 'Vault',
      title: 'Name',
      hint: vault.kind === 'folder' ? 'Anzeigename in Mitschrift. Der Ordner selbst behält seinen Namen.' : 'Heißt auf allen Geräten so, auch in der Cloud.',
      keywords: 'name umbenennen titel vault',
      control: <VaultNameSetting />,
    },
    {
      section: 'vault',
      group: 'Speicherort',
      title: vault.kind === 'folder' ? (isTauri ? `Vault „${vault.name}“` : `Ordner „${vault.name}“`) : 'Im Browser',
      hint:
        vault.kind === 'folder'
          ? `${vault.path ? `${vault.path}. ` : ''}Jede Notiz liegt dort als eigene Datei, lesbar auch ohne Mitschrift.`
          : `${builtinStorageName}. Ein Ordner als Speicherort ist sicherer und lässt sich mit anderen Programmen öffnen.`,
      keywords: 'speicherort ordner vault dateien pfad',
      control: isTauri ? undefined : (
        <span className="mb-settings-btns">
          {vault.kind === 'folder' && (
            <button type="button" className="b-btn" onClick={actions.unlinkFolder}>
              Trennen
            </button>
          )}
          <button type="button" className="b-btn" onClick={actions.pickFolder} disabled={!folderSupported} title={folderSupported ? undefined : 'Nur in Chrome und Edge'}>
            {vault.kind === 'folder' ? 'Anderer Ordner …' : 'Ordner wählen …'}
          </button>
        </span>
      ),
    },
    // In der App liegt der eingebaute Speicher im App-Ordner – dort löscht niemand bei Platzmangel.
    ...(status && !isTauri && vault.kind !== 'folder'
      ? [
          {
            section: 'vault' as const,
            group: 'Speicherort',
            title: 'Vor dem Löschen schützen',
            hint:
              (status.persisted
                ? 'Geschützt: Der Browser löscht die Notizen nicht von selbst.'
                : status.persisted === null
                ? 'Dieser Browser kann den Speicher nicht schützen.'
                : denied
                ? 'Der Browser hat abgelehnt. Meist klappt es erst, wenn Mitschrift installiert ist oder oft genutzt wird. Bis dahin helfen ein Ordner als Speicherort oder regelmäßige Backups.'
                : 'Nicht geschützt: Bei Platzmangel darf der Browser die Notizen löschen.') +
              (status.usage != null ? ` Belegt: ${formatBytes(status.usage)}.` : ''),
            control:
              status.persisted === false ? (
                <button type="button" className="b-btn" onClick={() => void protect()}>
                  Schutz anfordern
                </button>
              ) : status.persisted ? (
                <span className="st-ok">Geschützt</span>
              ) : undefined,
            keywords: 'speicherplatz persistent schutz',
          },
        ]
      : []),
    {
      section: 'vault',
      group: 'Vaults',
      title: 'Vaults verwalten',
      hint: 'Weitere Vaults anlegen, öffnen, umbenennen oder entfernen.',
      keywords: 'vaults wechseln anlegen neu öffnen entfernen verwalten',
      control: (
        <button type="button" className="b-btn" onClick={() => actions.openRoute(settingsPath('vaults'))}>
          Alle Vaults
        </button>
      ),
    },
    {
      section: 'vault',
      group: 'Backup',
      title: 'Backup',
      hint: `Alle Notizen, Dateien und Lernstände in einer Datei. ${lastBackup ? `Zuletzt gesichert am ${new Date(lastBackup).toLocaleDateString('de-DE')}.` : 'Noch keins gesichert.'}`,
      keywords: 'sichern einspielen wiederherstellen export exportieren',
      control: (
        <span className="mb-settings-btns">
          <button type="button" className="b-btn" onClick={actions.restore}>
            Einspielen …
          </button>
          <button type="button" className="b-btn" onClick={actions.backup}>
            Sichern …
          </button>
        </span>
      ),
    },
    {
      section: 'vaultSync',
      group: 'Sync',
      title: 'Sync (experimentell)',
      hint: 'Ende-zu-Ende-verschlüsselt zwischen deinen Geräten abgleichen und Notizen teilen. Braucht ein Konto. Ausgeschaltet bleibt alles lokal, Konto und Sync sind dann ausgeblendet.',
      keywords: 'sync konto beta experimentell synchronisieren teilen cloud datenschutz',
      control: <SyncSwitch onNavigate={actions.openRoute} />,
    },
    ...(!betaEnabled()
      ? []
      : [
          {
            section: 'vaultSync' as const,
            group: 'Sync',
            title: 'Sync für diesen Vault',
            hint: 'Den offenen Vault zwischen deinen Geräten abgleichen. Ein- und ausschalten geht je Vault; der Server sieht keine Inhalte und keine Namen.',
            keywords: 'sync synchronisieren geräte cloud vault ausschalten einschalten',
            wide: true,
            control: <SyncSettings />,
          },
        ]),
    { section: 'files', group: 'Dateien', title: 'Dateien', keywords: 'anhänge pdf bilder belegt speicherplatz dateien aufräumen', bare: true, control: <FilesView /> },
    { section: 'trash', group: 'Papierkorb', title: 'Papierkorb', keywords: 'gelöscht wiederherstellen papierkorb leeren', bare: true, control: <TrashView /> },
    { section: 'vaults', group: 'Alle Vaults', title: 'Alle Vaults', keywords: 'vaults wechseln anlegen neu öffnen entfernen verwalten cloud', bare: true, control: <VaultManager mode="settings" /> },
    // ---- Konto (nur mit eingeschaltetem Sync) ----
    ...(!betaEnabled()
      ? []
      : !account.user
      ? [
          {
            section: 'account' as const,
            group: 'Konto',
            title: account.pending ? 'Lädt …' : 'Nicht angemeldet',
            hint: 'Ein Konto brauchst du für Sync und Teilen. Anmelden geht mit E-Mail-Code oder mit Google, Apple, GitHub oder Microsoft. Ohne Konto bleibt alles auf diesem Gerät.',
            keywords: 'konto anmelden login account',
            control: account.pending ? undefined : <SignInOutButton />,
          },
        ]
      : [
          {
            section: 'account' as const,
            group: 'Konto',
            title: account.user.name || account.user.email,
            hint: account.user.name ? account.user.email : 'Angemeldet',
            keywords: 'konto abmelden account',
            control: <SignInOutButton />,
          },
          { section: 'account' as const, group: 'Profil', title: 'Anzeigename', hint: 'Sehen die Personen, mit denen du teilst.', keywords: 'name profil', control: <NameSetting /> },
          { section: 'account' as const, group: 'Profil', title: 'E-Mail-Adresse', hint: account.user.email, keywords: 'e-mail adresse ändern profil', control: <EmailSetting /> },
          {
            section: 'account' as const,
            group: 'Abo',
            title: billing ? describeBilling(billing) : 'Abo',
            hint: billing?.active ? 'Sync für deine Vaults und Teilen von Notizen und Ordnern.' : undefined,
            keywords: 'abo bezahlen preis kündigen rechnung plan',
            wide: !billing?.active,
            control: <BillingSettings userId={account.user.id} />,
          },
          { section: 'account' as const, group: 'Sicherheit', title: 'Verschlüsselung', hint: encryptionText(keyState), keywords: 'verschlüsselung entsperren einrichten schlüssel', control: <EncryptionAction /> },
          ...(isTauri
            ? []
            : [
                {
                  section: 'account' as const,
                  group: 'Sicherheit',
                  title: 'Anmelde-Passkeys',
                  hint: 'Anmelden mit Face ID, Touch ID oder Windows Hello statt E-Mail-Code.',
                  keywords: 'passkey anmelden login face id touch id',
                  wide: true,
                  control: <SignInPasskeySettings />,
                },
              ]),
          ...(keyState !== 'ready'
            ? []
            : [
                {
                  section: 'account' as const,
                  group: 'Sicherheit',
                  title: 'Wiederherstellungsschlüssel',
                  hint: 'Der Weg zurück, wenn alle Geräte weg sind. Wir kennen ihn nicht. Ein neuer macht den alten sofort ungültig, Notizen und Vaults bleiben.',
                  keywords: 'wiederherstellungsschlüssel recovery neu erzeugen',
                  control: (
                    <button type="button" className="b-btn" onClick={() => openKeyDialog('regenerate')}>
                      Neu erzeugen …
                    </button>
                  ),
                },
                {
                  section: 'account' as const,
                  group: 'Sicherheit',
                  title: 'Neues Gerät freigeben',
                  hint: 'Dieses Gerät gibt ein anderes frei, per Bestätigung oder QR-Code.',
                  keywords: 'gerät hinzufügen koppeln qr freigabe',
                  control: (
                    <button type="button" className="b-btn" onClick={() => openKeyDialog('approve')}>
                      Gerät hinzufügen …
                    </button>
                  ),
                },
                {
                  section: 'account' as const,
                  group: 'Sicherheit',
                  title: 'Passkeys',
                  hint: 'Ein neues Gerät per Face ID oder Touch ID entsperren, ohne Wiederherstellungsschlüssel.',
                  keywords: 'passkey face id touch id entsperren',
                  wide: true,
                  control: <PasskeySettings />,
                },
              ]),
          { section: 'account' as const, group: 'Geräte', title: 'Angemeldete Geräte', hint: 'Wo dein Konto gerade angemeldet ist.', keywords: 'geräte sitzungen abmelden', wide: true, control: <DevicesSettings /> },
          { section: 'account' as const, group: 'Cloud', title: 'Speicher in der Cloud', hint: 'Belegter Platz deiner synchronisierten Vaults.', keywords: 'cloud vaults speicher platz abo löschen bereiche', wide: true, control: <SpacesSettings /> },
          {
            section: 'account' as const,
            group: 'Löschen',
            title: 'Konto löschen',
            hint: 'Löscht das Konto und alles, was der Server von dir hat, auch die Cloud-Kopien deiner Vaults und deine Freigaben. Das Abo wird gekündigt. Notizen auf deinen Geräten bleiben.',
            keywords: 'löschen dsgvo konto entfernen',
            control: <DeleteAccountButton />,
          },
        ]),
    ...SHORTCUTS.flatMap((g) =>
      g.items.map(([title, keys]) => ({
        section: 'shortcuts' as const,
        group: g.group,
        title,
        keywords: 'tastenkürzel tastatur shortcut',
        control: <kbd className="mb-kbd">{formatShortcut(keys)}</kbd>,
      })),
    ),
    {
      section: 'about',
      group: 'Mitschrift',
      title: 'Version',
      hint: 'Notizen mit Lern-Blöcken – Karteikarten, Quiz und Lückentext direkt im Text.',
      control: <span className="mb-settings-value">{APP_VERSION}</span>,
    },
    {
      section: 'about',
      group: 'Mitschrift',
      title: 'Handbuch',
      hint: 'Alle Funktionen Schritt für Schritt erklärt.',
      keywords: 'hilfe anleitung',
      control: (
        <button type="button" className="b-btn" onClick={() => actions.openRoute('/handbuch')}>
          Öffnen
        </button>
      ),
    },
    {
      section: 'about',
      group: 'Rechtliches',
      title: 'Impressum & Datenschutz',
      hint: 'Wer hinter Mitschrift steht und wie wir mit deinen Daten umgehen.',
      keywords: 'impressum datenschutz datenschutzerklärung dsgvo rechtliches',
      control: <LegalLinks onNavigate={actions.openRoute} />,
    },
    {
      section: 'about',
      group: 'Mitschrift',
      title: 'Neuigkeiten dieser Version',
      hint: `Was in ${APP_VERSION} neu ist.`,
      keywords: 'changelog release notes',
      control: (
        <a className="b-btn" href={releaseNotesUrl(APP_VERSION)} target="_blank" rel="noreferrer">
          Ansehen
        </a>
      ),
    },
    ...(isTauri
      ? [
          {
            section: 'about' as const,
            group: 'Mitschrift',
            title: 'Auf Updates prüfen',
            hint: 'Sucht nach einer neueren Version der App.',
            keywords: 'aktualisieren update',
            control: (
              <button type="button" className="b-btn" onClick={() => void checkForUpdates({ manual: true })}>
                Jetzt prüfen
              </button>
            ),
          },
        ]
      : []),
  ];
}

/** Einstellungen (⌘,) als eigene Seite: links Suche und Bereiche, rechts der Bereich. Aufbau angelehnt an die Claude-App. */
export function SettingsPage() {
  const { section: slug } = useParams();
  const navigate = useNavigate();
  const mobile = useIsMobile();
  const fromUrl = sectionFromSlug(slug);
  // Auf dem Handy zeigt `/einstellungen` erst die Liste, am Desktop gleich den zuletzt offenen Bereich.
  const section: SectionId | null = fromUrl ?? (mobile ? null : lastSection());
  const query = useSettingsQuery();
  const setQuery = setSettingsQuery;
  // Am Desktop mit offener Seitenleiste stehen Suche und Bereiche dort (siehe Sidebar), nicht auf der Seite.
  const { sidebarOpen } = useOutletContext<LayoutContext>();
  const overlay = useMedia(SIDE_OVERLAY_QUERY);
  const navInSide = sidebarOpen && !overlay;
  const searchRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const actions = useMemo<Actions>(() => {
    const menu = getSettingsActions();
    const noop = () => {};
    return {
      pickFolder: menu?.pickFolder ?? noop,
      unlinkFolder: menu?.unlinkFolder ?? noop,
      backup: menu?.backup ?? noop,
      restore: menu?.restore ?? noop,
      openWelcome: menu?.openWelcome ?? noop,
      openRoute: (path) => navigate(path),
    };
  }, [navigate]);
  const entries = useEntries(actions);

  useEffect(() => {
    document.title = 'Einstellungen – Mitschrift';
    // Suche beim Verlassen der Einstellungen vergessen.
    return () => setSettingsQuery('');
  }, []);
  useEffect(() => {
    if (fromUrl) setLastSection(fromUrl);
    mainRef.current?.scrollTo({ top: 0 });
  }, [fromUrl]);

  // Esc: erst die Suche leeren, dann zurück dahin, wo man herkam. Offene Dialoge haben Vorrang.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role=dialog],[role=alertdialog],.ctx-menu')) return;
      if (query) {
        setQuery('');
        return;
      }
      navigate(settingsReturn());
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [query, navigate]);

  const pick = (id: SectionId) => {
    setQuery('');
    navigate(settingsPath(id), { replace: !mobile });
  };

  const q = norm(query.trim());
  const shown = useMemo(() => {
    if (q) return entries.filter((e) => norm(`${e.title} ${e.hint ?? ''} ${e.keywords ?? ''} ${SECTION_LABEL[e.section]} ${e.group}`).includes(q));
    return section ? entries.filter((e) => e.section === section) : [];
  }, [entries, q, section]);

  if (slug && !fromUrl) return <Navigate to={settingsPath()} replace />;

  // Gruppen in Reihenfolge; bei der Suche mit dem Bereich davor.
  const groups: { key: string; section: SectionId; title: string; items: Entry[] }[] = [];
  for (const e of shown) {
    const key = `${e.section}·${e.group}`;
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, section: e.section, title: e.group, items: [] }));
    g.items.push(e);
  }
  // Nur eine Gruppe, die wie der Bereich heißt: keine doppelte Überschrift.
  const single = !q && groups.length === 1 && section && groups[0].title === SECTION_LABEL[section];

  const nav = (
    <nav className="st-nav" aria-label="Bereiche">
      <label className="st-search">
        <Icon name="search" />
        <input ref={searchRef} type="search" placeholder="Einstellungen suchen" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Einstellungen durchsuchen" />
      </label>
      {visibleNav().map((g, gi) => (
        <div key={gi} className="st-navgroup">
          {g.map((s) => (
            <button key={s.id} type="button" className="st-navitem" aria-current={!q && section === s.id ? 'page' : undefined} onClick={() => pick(s.id)}>
              <Icon name={s.icon} className="st-navicon" />
              <span className="st-navtext">{s.label}</span>
              {mobile && <Icon name="chevron" />}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );

  const showMain = !mobile || section || q;
  return (
    <div className={`mb-settings st-page${mobile ? ' is-mobile' : ''}${navInSide ? ' is-nav-side' : ''}`}>
      <div className="st-inner">
        {!navInSide && (!mobile || !section || q) && (
          <header className="st-head">
            <h1>Einstellungen</h1>
          </header>
        )}
        <div className="st-body">
          {!navInSide && (!mobile || (!section && !q) || q) && nav}
          {showMain && (
            <main ref={mainRef} className="st-main">
              {mobile && section && !q && (
                <button type="button" className="st-back" onClick={() => navigate(settingsPath())}>
                  <Icon name="chevron" /> Einstellungen
                </button>
              )}
              {q ? (
                <header className="st-section-head">
                  <h2>Suchergebnisse</h2>
                  {groups.length === 0 && <p>Keine Einstellung gefunden für „{query}“.</p>}
                </header>
              ) : (
                section && (
                  <header className="st-section-head">
                    <h2>{SECTION_LABEL[section]}</h2>
                    <p>{SECTION_INTRO[section]}</p>
                  </header>
                )
              )}
              {groups.map((g) => (
                <section key={g.key} className="st-group">
                  {!single &&
                    (q ? (
                      <h3>
                        <button type="button" className="st-crumb" onClick={() => pick(g.section)}>
                          {SECTION_LABEL[g.section]}
                        </button>
                        <span aria-hidden="true"> · </span>
                        {g.title}
                      </h3>
                    ) : (
                      <h3>{g.title}</h3>
                    ))}
                  <div className="st-rows">
                    {g.items.map((e) => (
                      e.bare && !q ? (
                        <div key={`${e.section}-${e.title}`} className="st-embed">
                          {e.control}
                        </div>
                      ) : (
                      <div key={`${e.section}-${e.title}`} className={`mb-settings-row${e.wide ? ' is-wide' : ''}`}>
                        <div className="mb-settings-text">
                          <span className="mb-settings-title">{e.title}</span>
                          {e.hint && <span className="mb-settings-hint">{e.hint}</span>}
                        </div>
                        {e.bare ? (
                          <div className="mb-settings-control">
                            <button type="button" className="b-btn" onClick={() => pick(e.section)}>
                              Öffnen
                            </button>
                          </div>
                        ) : (
                          e.control && <div className="mb-settings-control">{e.control}</div>
                        )}
                      </div>
                      )
                    ))}
                  </div>
                </section>
              ))}
            </main>
          )}
        </div>
      </div>
    </div>
  );
}
