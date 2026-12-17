import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { themeMeta, useTheme, type Theme } from './theme';
import { codeThemeMeta, useCodeTheme, type CodeTheme } from './codeTheme';
import { ZOOM_STEPS, setZoom, useDocZoom } from './docZoom';
import { setHighlight, useHighlight } from '@/glossary/store';
import { blinkCaret } from '@/editor/caretBlink';
import { CARET_STYLES, type CaretStyle, DOC_FONTS, FONT_SIZES, LINE_HEIGHTS, PAGE_WIDTHS, resetPrefs, setPref, usePrefs, type DocFont, type FontSize, type LineHeight, type PageWidth } from './prefs';
import { getFocus, subscribeFocus, toggleFocusDim, toggleFocusTypewriter } from './focusMode';
import { loadLearnPrefs, saveLearnPrefs, type LearnPrefs } from '@/learn/store';
import { TRASH_DAYS } from './actions';
import { checkForUpdates, releaseNotesUrl } from './appUpdate';
import { lastBackupAt } from '@/storage/backup';
import { requestPersistence, storageStatus, type StorageStatus } from '@/storage/persist';
import { AccountSettings, DataSettings, ProfileSettings, SecuritySettings, useSession } from '@/account';
import { SpacesSettings } from './SpacesSettings';
import { LegalLinks } from '@/legal/LegalLinks';
import { betaEnabled } from '@/sync/beta';
import { SyncSettings } from './SyncSettings';
import { SyncSwitch } from './SyncSwitch';
import { folderSupported, setVaultManagerOpen, useVaultState } from '@/storage/vault';
import { builtinStorageName, isTauri } from '@/platform';
import { Icon } from '@/ui/Icon';
import { formatShortcut } from '@/ui/shortcut';
import { version as APP_VERSION } from '../../package.json';
import { useIsMobile } from '@/hooks/useMedia';
import { getSettingsActions, sectionFromSlug, settingsPath, settingsReturn, type SectionId, type SettingsActions } from './settingsNav';
import type { ConnectorEntry } from '@/connectors/settings';

/** Menü-Aktionen plus Navigation innerhalb der App. */
type Actions = SettingsActions & { openRoute: (path: string) => void };

const NAV: { label: string; items: { id: SectionId; label: string }[] }[] = [
  {
    label: 'Präferenzen',
    items: [
      { id: 'general', label: 'Allgemein' },
      { id: 'writing', label: 'Schreiben' },
      { id: 'learning', label: 'Lernen' },
      { id: 'appearance', label: 'Erscheinungsbild' },
    ],
  },
  ...(isTauri ? [{ label: 'Verbinden', items: [{ id: 'connectors' as const, label: 'Konnektoren' }] }] : []),
  {
    label: 'Daten',
    items: [
      { id: 'storage', label: 'Speicher & Backup' },
      { id: 'account', label: 'Konto' },
    ],
  },
  {
    label: 'Hilfe',
    items: [
      { id: 'shortcuts', label: 'Tastenkürzel' },
      { id: 'about', label: 'Über Mitschrift' },
    ],
  },
];
const SECTION_LABEL = Object.fromEntries(NAV.flatMap((g) => g.items.map((i) => [i.id, i.label]))) as Record<SectionId, string>;
/** Ein Satz unter der Bereichsüberschrift. */
const SECTION_INTRO: Record<SectionId, string> = {
  general: 'Dokument-Zoom, Glossar und der Einstieg.',
  writing: 'Wie Text in Notizen aussieht und sich schreibt.',
  learning: 'Wie oft und wie viel du wiederholst.',
  appearance: 'Farben, Bedienung und der Cursor.',
  connectors: 'KI-Agenten und andere Programme an deine Notizen anschließen.',
  storage: 'Wo deine Notizen liegen und wie du sie sicherst.',
  account: 'Anmeldung, Verschlüsselung, Geräte und Abo.',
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
}

const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Allgemein',
    items: [
      ['Suchen & Befehle', '⌘K'],
      ['Einstellungen', '⌘,'],
      ['Seitenleiste durchsuchen', '⌘F'],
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
let lastSection: SectionId = 'general';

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

function useEntries(actions: Actions): Entry[] {
  const zoom = useDocZoom();
  const highlight = useHighlight();
  const { theme, setTheme } = useTheme();
  const { theme: codeTheme, setCodeTheme } = useCodeTheme();
  const vault = useVaultState();
  const account = useSession();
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
      hint: 'Skaliert Notizen und Handbuch, nicht die Leisten.',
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
      group: 'Dokument',
      title: 'Begriffe hervorheben',
      hint: 'Glossar-Begriffe im Text unterstreichen.',
      keywords: 'glossar',
      control: <input type="checkbox" role="switch" checked={highlight} onChange={(e) => setHighlight(e.target.checked)} />,
    },
    {
      section: 'general',
      group: 'Einstieg',
      title: 'Willkommens-Notiz',
      hint: 'Die Einführungsnotiz erneut öffnen.',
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
      hint: 'Setzt Zoom, Seitenbreite, Schrift, Cursor, Fokus-Optionen und Animationen auf die Standardwerte. Notizen bleiben unberührt.',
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
      hint: 'Grundgröße des Fließtexts. Der Dokument-Zoom skaliert zusätzlich alles.',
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
      group: 'Schreiben',
      title: 'Rechtschreibprüfung',
      hint: 'Unterkringelt Tippfehler mit der Prüfung deines Systems.',
      keywords: 'tippfehler korrektur spellcheck',
      control: toggle(prefs.spellcheck, (v) => setPref('spellcheck', v)),
    },
    {
      section: 'writing',
      group: 'Fokus-Modus',
      title: 'Aktuellen Absatz hervorheben',
      hint: 'Alles außer dem Absatz mit dem Cursor wird abgedunkelt.',
      keywords: 'abdunkeln konzentration',
      control: toggle(focus.dim, toggleFocusDim),
    },
    {
      section: 'writing',
      group: 'Fokus-Modus',
      title: 'Schreibmaschinen-Modus',
      hint: 'Die Zeile mit dem Cursor bleibt in der Mitte des Fensters.',
      keywords: 'typewriter mitte',
      control: toggle(focus.typewriter, toggleFocusTypewriter),
    },
    // ---- Lernen ----
    {
      section: 'learning',
      group: 'Wiederholen',
      title: 'Gewünschte Behaltensquote',
      hint: 'Wie viele Karten du beim Wiederholen noch wissen willst. Höher heißt häufigere Wiederholungen.',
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
      group: 'Lernen',
      title: 'Karten wiederholen',
      hint: 'Zur Wiederholung mit dem Lernplan.',
      keywords: 'lernplan klausur',
      control: (
        <button type="button" className="b-btn" onClick={() => actions.openRoute('/lernen')}>
          Öffnen
        </button>
      ),
    },
    {
      section: 'appearance',
      group: 'Darstellung',
      title: 'Design',
      hint: 'Hell, dunkel oder passend zum System.',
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
      group: 'Darstellung',
      title: 'Farbpalette',
      hint: 'Eigenständige Farbwelten statt Hell/Dunkel. Sie bringen ihre eigene Akzentfarbe mit.',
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
      group: 'Code',
      title: 'Code-Theme',
      hint: 'Farben für Syntax-Highlighting in Codeblöcken.',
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
      group: 'Bedienung',
      title: 'Animationen reduzieren',
      hint: 'Blendet Übergänge und Einblend-Effekte aus – ruhiger und ressourcenschonender.',
      keywords: 'bewegung motion barrierefreiheit',
      control: toggle(prefs.reduceMotion, (v) => setPref('reduceMotion', v)),
    },
    {
      section: 'appearance',
      group: 'Bedienung',
      title: 'Kompakte Notizliste',
      hint: 'Zeigt in der Seitenleiste nur Titel und Tags, ohne Textvorschau.',
      keywords: 'seitenleiste vorschau liste',
      control: toggle(prefs.compactList, (v) => setPref('compactList', v)),
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Vorschau',
      hint: 'Gilt für den Text in Notizen, mit Maus oder Trackpad.',
      keywords: 'cursor caret schreibmarke',
      control: <CaretPreview />,
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Sichtbar',
      hint: 'Wie lange der Cursor beim Blinken zu sehen ist.',
      keywords: 'cursor caret tempo blinken an geschwindigkeit',
      control: range('Cursor sichtbar', prefs.caretOn, 100, 1500, 10, 'ms', (v) => setPref('caretOn', v)),
    },
    {
      section: 'appearance',
      group: 'Cursor',
      title: 'Unsichtbar',
      hint: 'Wie lange er verschwindet. Bei 0 blinkt er nicht.',
      keywords: 'cursor caret tempo blinken aus geschwindigkeit',
      control: range('Cursor unsichtbar', prefs.caretOff, 0, 1500, 10, 'ms', (v) => setPref('caretOff', v)),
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
      hint: prefs.caretColor ? 'Eigene Farbe.' : 'Folgt der Akzentfarbe des Designs.',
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
    {
      section: 'storage',
      group: 'Speicherort',
      title: 'Speicherort',
      hint: vault.kind === 'folder' ? `${isTauri ? 'Vault' : 'Ordner'} „${vault.name}“ – jede Notiz liegt dort als Datei.` : builtinStorageName,
      keywords: 'ordner vault dateien',
      control: isTauri ? (
        <button type="button" className="b-btn" onClick={() => setVaultManagerOpen(true)}>
          Vaults verwalten …
        </button>
      ) : (
        <span className="mb-settings-btns">
          <button type="button" className="b-btn" onClick={() => setVaultManagerOpen(true)}>
            Vaults verwalten …
          </button>
          {vault.kind === 'folder' && (
            <button type="button" className="b-btn" onClick={actions.unlinkFolder}>
              Trennen
            </button>
          )}
          <button type="button" className="b-btn" onClick={actions.pickFolder} disabled={!folderSupported} title={folderSupported ? undefined : 'Nur in Chrome/Edge'}>
            {vault.kind === 'folder' ? 'Anderer Ordner …' : 'Ordner wählen …'}
          </button>
        </span>
      ),
    },
    {
      section: 'storage' as const,
      group: 'Sync',
      title: 'Sync (experimentell)',
      hint: 'Konto, Ende-zu-Ende-verschlüsselter Sync zwischen Geräten und Teilen – Beta. Aus: Konto und Sync sind ausgeblendet, deine Notizen bleiben lokal.',
      keywords: 'sync konto beta experimentell synchronisieren teilen cloud datenschutz',
      control: <SyncSwitch onNavigate={actions.openRoute} />,
    },
    ...(!betaEnabled() ? [] : [{
      section: 'account' as const,
      group: 'Konto',
      title: 'Konto',
      hint: 'Anmeldung per E-Mail-Code oder Google, Apple, GitHub, Microsoft. Nötig für Sync und Teilen; lokal arbeitest du auch ohne Konto.',
      keywords: 'konto anmelden login abmelden geräte sitzungen löschen account verschlüsselung wiederherstellungsschlüssel entsperren koppeln',
      control: <AccountSettings />,
    },
    ...(!account.user ? [] : [
      { section: 'account' as const, group: 'Profil', title: 'Profil', hint: 'Anzeigename und E-Mail-Adresse.', keywords: 'name e-mail adresse ändern profil', control: <ProfileSettings /> },
      { section: 'account' as const, group: 'Entsperr-Wege', title: 'Entsperr-Wege', hint: 'Wiederherstellungsschlüssel, Passkeys und Freigabe auf einem anderen Gerät.', keywords: 'wiederherstellungsschlüssel passkey sicherheit neu erzeugen gerät hinzufügen', control: <SecuritySettings /> },
      { section: 'account' as const, group: 'Speicher in der Cloud', title: 'Speicher in der Cloud', hint: 'Belegter Platz deiner synchronisierten Vaults und Abo.', keywords: 'cloud vaults speicher platz abo löschen bereiche', control: <SpacesSettings /> },
      { section: 'account' as const, group: 'Daten', title: 'Daten & Konto löschen', hint: 'Alles exportieren oder das Konto samt Serverdaten löschen.', keywords: 'export löschen dsgvo konto', control: <DataSettings onBackup={actions.backup} /> },
    ]),
    {
      section: 'storage' as const,
      group: 'Sync für diesen Vault',
      title: 'Sync für diesen Vault',
      hint: 'Den offenen Vault Ende-zu-Ende-verschlüsselt zwischen deinen Geräten abgleichen. Ein-/ausschalten geht je Vault; der Server sieht keine Inhalte und keine Namen.',
      keywords: 'sync synchronisieren geräte cloud vault ausschalten einschalten',
      control: <SyncSettings />,
    }]),
    // In der App liegt der eingebaute Speicher im App-Ordner – dort löscht niemand bei Platzmangel.
    ...(status && !isTauri
      ? [
          {
            section: 'storage' as const,
            group: 'Speicherort',
            title: 'Schutz vor automatischem Löschen',
            hint:
              (status.persisted
                ? 'Geschützt – der Browser löscht die Notizen nicht von selbst.'
                : status.persisted === null
                ? 'Dieser Browser kann den Speicher nicht schützen.'
                : denied
                ? 'Der Browser hat abgelehnt. Er gewährt den Schutz meist erst, wenn Mitschrift als App installiert oder häufig genutzt wird. Sicherer: einen Ordner als Speicherort wählen oder regelmäßig ein Backup sichern.'
                : 'Nicht geschützt – der Browser darf bei Platzmangel löschen. Einen Ordner als Speicherort zu wählen oder Backups zu sichern schützt zuverlässig.') +
              (status.usage != null ? ` Belegt: ${formatBytes(status.usage)}.` : ''),
            control:
              status.persisted === false ? (
                <button type="button" className="b-btn" onClick={() => void protect()}>
                  Schutz anfordern
                </button>
              ) : undefined,
            keywords: 'speicherplatz persistent',
          },
        ]
      : []),
    {
      section: 'storage',
      group: 'Backup',
      title: 'Backup',
      hint: lastBackup ? `Letztes Backup: ${new Date(lastBackup).toLocaleDateString('de-DE')}.` : 'Noch kein Backup gesichert.',
      keywords: 'sichern einspielen wiederherstellen export',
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
      section: 'storage',
      group: 'Dateien',
      title: 'Dateien & Speicherplatz',
      hint: 'Alle hochgeladenen Dateien ansehen, herunterladen oder aufräumen.',
      keywords: 'anhänge pdf bilder belegt',
      control: (
        <button type="button" className="b-btn" onClick={() => actions.openRoute('/dateien')}>
          Öffnen
        </button>
      ),
    },
    {
      section: 'storage',
      group: 'Dateien',
      title: 'Papierkorb',
      hint: `Gelöschte Notizen bleiben ${TRASH_DAYS} Tage im Papierkorb und lassen sich wiederherstellen.`,
      keywords: 'gelöscht wiederherstellen',
      control: (
        <button type="button" className="b-btn" onClick={() => actions.openRoute('/papierkorb')}>
          Öffnen
        </button>
      ),
    },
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
      group: 'Mitschrift',
      title: 'Impressum & Datenschutz',
      hint: 'Wer hinter Mitschrift steht und wie wir mit Daten umgehen.',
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
  const section: SectionId | null = fromUrl ?? (mobile ? null : lastSection);
  const [query, setQuery] = useState('');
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
  }, []);
  useEffect(() => {
    if (fromUrl) lastSection = fromUrl;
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
      {NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'account' || betaEnabled()) })).map((g) => (
        <div key={g.label} className="st-navgroup">
          <span className="st-navlabel">{g.label}</span>
          {g.items.map((s) => (
            <button key={s.id} type="button" className="st-navitem" aria-current={!q && section === s.id ? 'page' : undefined} onClick={() => pick(s.id)}>
              {s.label}
              {mobile && <Icon name="chevron" />}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );

  const showMain = !mobile || section || q;
  return (
    <div className={`mb-settings st-page${mobile ? ' is-mobile' : ''}`}>
      <div className="st-inner">
        {(!mobile || !section || q) && (
          <header className="st-head">
            <h1>Einstellungen</h1>
          </header>
        )}
        <div className="st-body">
          {(!mobile || (!section && !q) || q) && nav}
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
                      <div key={`${e.section}-${e.title}`} className={`mb-settings-row${e.wide ? ' is-wide' : ''}`}>
                        <div className="mb-settings-text">
                          <span className="mb-settings-title">{e.title}</span>
                          {e.hint && <span className="mb-settings-hint">{e.hint}</span>}
                        </div>
                        {e.control && <div className="mb-settings-control">{e.control}</div>}
                      </div>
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
