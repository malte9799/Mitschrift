import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { Editor } from '@tiptap/react';
import { blockTypes, type BlockCategory, type BlockTypeId } from '@/editor/blockTypes';
import { OPEN_LINK_EVENT } from '@/editor/Toolbar';
import { selectAllBlocks } from '@/editor/BlockSelection';
import { lockSelection } from '@/blocks/revision/lock';
import { alignEntries, blockEntry, clearFormatEntry, listEntries, markEntries, textStyleEntries } from '@/editor/formatMenu';
import { exportFormatsFor, exportNote, type ExportFormat } from '@/export';
import { createNote } from './actions';
import { NEW_KINDS } from './noteKind';
import { ensureDailyNote } from './dailyNote';
import { openCapture } from './capture';
import { toggleFocus, toggleFocusDim, toggleFocusTypewriter, useFocus } from './focusMode';
import { noteHref } from './noteLinks';
import { useFolders } from '@/hooks/useFolders';
import { folderMenu } from './folderActions';
import { openFolderDialog } from './folderDialogStore';
import { version as APP_VERSION } from '../../package.json';
import { builtinTemplates, userTemplates } from './templates';
import { FOCUS_SEARCH_EVENT, useActiveNote } from './activeNote';
import { useTheme } from './theme';
import { codeThemeMeta, useCodeTheme } from './codeTheme';
import { welcomeNote } from './welcome';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { formatShortcut, matchesShortcut } from '@/ui/shortcut';
import { reloadTerms, setHighlight, useHighlight } from '@/glossary/store';
import { termFromSelection } from '@/editor/Toolbar';
import { runImport, runInkImport } from '@/import';
import { runPresentationImport } from '@/import/presentation/run';
import { downloadBackup, lastBackupAt, readBackup, restoreBackup } from '@/storage/backup';
import { storageStatus, type StorageStatus } from '@/storage/persist';
import { chooseFolder, disconnectFolder, folderSupported, openVault, setVaultManagerOpen, useVaultManagerOpen, useVaultState, vaultName } from '@/storage/vault';
import { useVaultList } from '@/storage/vault/vaultList';
import { VaultManager } from './VaultManager';
import { builtinStorageName, isTauri } from '@/platform';
import { syncNativeMenu, type NativeEntry, type NativeMenu } from '@/platform/nativeMenu';
import { notifyNotesChanged, useNotes } from '@/hooks/useNotes';
import { notifyTagsChanged } from '@/hooks/useTags';
import { usePrefs } from './prefs';
import { isSettingsPath, setSettingsActions, settingsPath, settingsReturn } from './settingsNav';
import { toggleAssistant } from '@/connectors/events';
import { useConnectorConfig } from '@/connectors/config';
import { pasteInto } from '@/ui/clipboard';
import { ContextMenuHost } from '@/ui/contextMenu';
import { checkForUpdates } from './appUpdate';
import { UpdateNotice } from './UpdateNotice';
import { openReportDialog, ReportDialogHost } from './ReportDialog';
import { requestShare } from './shareStore';
import { askMigration } from './vaultPrompts';
import { reloadEvents } from './eventStore';
import { plural } from '@/ui/plural';
import { resetZoom, useActiveZoom, zoomIn, zoomOut } from './docZoom';
import { MobileMenu, type MobileSection } from './MobileMenu';
import { useIsMobile } from '@/hooks/useMedia';
import { registerCommandSource, togglePalette, type PaletteCommand } from './paletteStore';

export type MenuEntry =
  | {
      type?: 'item';
      label: string;
      /** Anzeige im macOS-Stil, z. B. „⇧⌘S“. */
      shortcut?: string;
      /** Tastenkürzel global abfangen; sonst nur Anzeige (Editor/Browser erledigen es selbst). */
      bind?: boolean;
      action?: () => void;
      disabled?: boolean;
      checked?: boolean;
      submenu?: MenuEntry[];
    }
  | { type: 'separator' };

type Item = Exclude<MenuEntry, { type: 'separator' }>;

interface MenuDef {
  label: string;
  items: MenuEntry[];
  /** Fett gesetzter App-Name ganz links. */
  app?: boolean;
  /** Suchfeld über den Einträgen, das alle Menüs durchsucht (Hilfe-Menü wie unter macOS). */
  search?: boolean;
}


interface MenuBarProps {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
}

const SEP: MenuEntry = { type: 'separator' };
const isItem = (e: MenuEntry | undefined): e is Item => !!e && e.type !== 'separator';
const selectable = (e: MenuEntry | undefined) => isItem(e) && !e.disabled;

/** Im Menü ausgeschrieben, wo die Kurzform (z. B. „H1“) für Leisten gedacht ist. */
/** Ist gerade Text (Editor, Eingabefeld, Seite) oder ein ganzer Block markiert? */
function nothingSelected(editor: Editor | null): boolean {
  if (document.querySelector('.is-block-selected')) return false;
  if (editor?.view.hasFocus() && !editor.state.selection.empty) return false;
  const el = document.activeElement;
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.selectionStart !== el.selectionEnd) return false;
  const sel = window.getSelection();
  return !sel || sel.isCollapsed;
}

/** Menüeinträge flach mit Pfad – für die Suchpalette. Deaktivierte und reine Untermenüs fallen weg. */
function paletteCommands(menus: MenuDef[]): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  const walk = (entries: MenuEntry[], path: string[]) => {
    for (const e of entries) {
      if (!isItem(e) || e.disabled) continue;
      if (e.submenu) walk(e.submenu, [...path, e.label]);
      else if (e.action && e.label !== 'Suchen & Befehle …') out.push({ label: e.label, path, shortcut: e.shortcut, checked: e.checked, action: e.action });
    }
  };
  for (const m of menus) walk(m.items, [m.label]);
  return out;
}

function allItems(entries: MenuEntry[]): Item[] {
  return entries.flatMap((e) => (isItem(e) ? [e, ...(e.submenu ? allItems(e.submenu) : [])] : []));
}

/** Steht der Cursor in einem einfachen Eingabefeld (Titel, Suche …)? Dort gelten die Bearbeiten-Befehle dem Feld. */
function fieldFocused(): HTMLInputElement | HTMLTextAreaElement | null {
  const a = document.activeElement;
  return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? a : null;
}

function toNative(entries: MenuEntry[], prefix: number[]): NativeEntry[] {
  return entries.map((e, i): NativeEntry => {
    if (!isItem(e)) return { type: 'separator' };
    const ref = [...prefix, i];
    return { label: e.label, shortcut: e.shortcut, disabled: e.disabled, checked: e.checked, ref, submenu: e.submenu && toNative(e.submenu, ref) };
  });
}

/** Systemeinträge, die Text-Bearbeitung im WebView erst möglich machen (⌘C/⌘X/⌘V gehen sonst nicht). */
const NATIVE_EDIT: Record<string, NativeEntry['predefined']> = { Ausschneiden: 'Cut', Kopieren: 'Copy', Einsetzen: 'Paste' };

/**
 * Die Menüdaten für die native macOS-Menüleiste: dieselben Einträge, ergänzt um das, was zu jeder Mac-App
 * gehört (Dienste, Ausblenden, Beenden, Fenster-Menü). Kopieren/Ausschneiden/Einsetzen und Vollbild übernimmt das System.
 */
function nativeMenus(menus: MenuDef[]): NativeMenu[] {
  const out: NativeMenu[] = menus.map((m, i) => ({ label: m.label, items: toNative(m.items, [i]) }));
  const sep: NativeEntry = { type: 'separator' };
  out[0].items.push(
    sep,
    { predefined: 'Services', label: 'Dienste' },
    sep,
    { predefined: 'Hide', label: 'Mitschrift ausblenden' },
    { predefined: 'HideOthers', label: 'Andere ausblenden' },
    { predefined: 'ShowAll', label: 'Alle einblenden' },
    sep,
    { predefined: 'Quit', label: 'Mitschrift beenden' },
  );
  for (const m of out) {
    m.items = m.items.map((e) => (e.label && NATIVE_EDIT[e.label] ? { predefined: NATIVE_EDIT[e.label], label: e.label } : e));
    // Vollbild kommt ins Fenster-Menü (System statt Browser-Vollbild).
    const fs = m.items.findIndex((e) => e.label?.startsWith('Vollbildmodus'));
    if (fs >= 0) m.items.splice(m.items[fs - 1]?.type === 'separator' ? fs - 1 : fs, m.items[fs - 1]?.type === 'separator' ? 2 : 1);
  }
  const help = out.findIndex((m) => m.label === 'Hilfe');
  out.splice(help < 0 ? out.length : help, 0, {
    label: 'Fenster',
    items: [
      { predefined: 'Minimize', label: 'Im Dock ablegen' },
      { predefined: 'Zoom', label: 'Zoomen' },
      { predefined: 'Fullscreen', label: 'Vollbildmodus' },
      sep,
      { predefined: 'BringAllToFront', label: 'Alle nach vorne bringen' },
      sep,
      { predefined: 'CloseWindow', label: 'Fenster schließen' },
    ],
  });
  return out;
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t: number;
    const tick = () => {
      setNow(new Date());
      t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    t = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    return () => window.clearTimeout(t);
  }, []);
  return now;
}

/** Menüleiste im Stil der macOS-Leiste: App-Menü, Ablage, Bearbeiten, Format, Einfügen, Darstellung, Hilfe. */
export function MenuBar({ sidebarOpen, toggleSidebar }: MenuBarProps) {
  const active = useActiveNote();
  const { theme, setTheme } = useTheme();
  const { theme: codeTheme, setCodeTheme } = useCodeTheme();
  const glossaryHighlight = useHighlight();
  const docZoom = useActiveZoom();
  const navigate = useNavigate();
  const focus = useFocus();
  const mobile = useIsMobile();
  const { pathname } = useLocation();
  const now = useClock();
  const [open, setOpen] = useState<number | null>(null);
  /** Hervorgehobener Eintrag je Ebene: [Index im Menü, Index im Untermenü …]. */
  const [path, setPath] = useState<number[]>([]);
  const [about, setAbout] = useState(false);
  const showMenuBar = usePrefs().menuBar;
  const vault = useVaultState();
  const vaults = useVaultList();
  const managerOpen = useVaultManagerOpen();

  /** App: bekannte Vaults zum Wechseln, wie Obsidians Vault-Menü. */
  function vaultSubmenu(): MenuEntry[] {
    const current = vault.kind === 'folder' ? vault.path : undefined;
    return [
      ...vaults.map((v) => ({
        label: vaultName(v.path),
        checked: v.path === current,
        action: () => void (v.path !== current && openVault(v.path, askMigration)),
      })),
      ...(vaults.length ? [SEP] : []),
      { label: 'Vaults verwalten …', shortcut: '⇧⌘O', bind: true, action: () => setVaultManagerOpen(true) },
    ];
  }
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  const barRef = useRef<HTMLElement>(null);
  const titleRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const note = active?.note ?? null;
  const allNotes = useNotes();
  const folders = useFolders();
  const ownTemplates = userTemplates(allNotes ?? []);
  // Editor-Befehle nur im Bearbeiten-Modus.
  const ed = active && !active.learning ? active.editor : null;
  /** Rückgängig/Wiederholen gilt auch für die Arbeitsfläche (Präsentation, Handschrift). */
  const histEd = ed ?? active?.canvasEditor ?? null;
  const history = (cmd: 'undo' | 'redo') => {
    // Text auf einer Folie hat seinen eigenen Verlauf.
    if ((isTauri && fieldFocused()) || document.activeElement?.closest('.pe-editing')) return void document.execCommand(cmd);
    if (ed) ed.chain().focus()[cmd]().run();
    else histEd?.commands[cmd]();
  };
  const assistantOn = useConnectorConfig().assistant;
  const hasSelection = !!ed && !ed.state.selection.empty;

  async function newNote(init?: Parameters<typeof createNote>[0]) {
    const n = await createNote(init);
    navigate(`/n/${n.id}`);
  }

  function runExport(format: ExportFormat) {
    if (!active) return;
    exportNote(active.note, format, (active.editor ?? active.canvasEditor)?.getJSON(), active.canvasIndex?.()).catch((err) => {
      console.error(err);
      void alertDialog(`Export fehlgeschlagen${err instanceof Error && err.message ? `: ${err.message}` : '.'} Versuch es noch einmal oder wähle ein anderes Format.`);
    });
  }

  /** Vorhandene Willkommens-Notiz öffnen, statt bei jedem Klick eine neue anzulegen. */
  function openWelcome() {
    const welcome = welcomeNote();
    const existing = (allNotes ?? []).find((n) => n.title === welcome.title);
    if (existing) navigate(noteHref(existing.id));
    else void newNote(welcome);
  }

  function runBackup() {
    downloadBackup().catch((err) => {
      console.error(err);
      void alertDialog(`Backup fehlgeschlagen${err instanceof Error && err.message ? `: ${err.message}` : '.'} Prüfe, ob genug Speicherplatz frei ist, und versuch es noch einmal.`);
    });
  }

  function runRestore() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const { dump, exportedAt } = await readBackup(file);
        const ok = await confirmDialog(
          `Backup vom ${new Date(exportedAt).toLocaleString('de-DE')} mit ${plural(dump.notes.length, 'Notiz', 'Notizen')} einspielen? ` +
            'Vorhandene Notizen bleiben erhalten; bei gleichen Notizen gewinnt die neuere Fassung.',
          { confirmLabel: 'Einspielen' },
        );
        if (!ok) return;
        const r = await restoreBackup(dump);
        notifyNotesChanged();
        notifyTagsChanged();
        await Promise.all([reloadTerms(), reloadEvents()]);
        await alertDialog(`Backup eingespielt: ${r.added} neu, ${r.updated} aktualisiert, ${r.skipped} unverändert.`);
      } catch (err) {
        console.error(err);
        await alertDialog(err instanceof Error ? err.message : 'Backup konnte nicht gelesen werden.');
      }
    };
    input.click();
  }

  async function pickFolder() {
    try {
      await chooseFolder({ confirmMigration: askMigration });
    } catch (err) {
      console.error(err);
      const detail = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
      await alertDialog(`Der Ordner konnte nicht geöffnet werden.${detail ? ` (${detail})` : ''}`);
    }
  }

  async function unlinkFolder() {
    if (vault.kind !== 'folder') return;
    const ok = await confirmDialog(
      `Ordner „${vault.name}“ trennen? Die Dateien bleiben dort liegen; Mitschrift nutzt danach wieder den ${builtinStorageName}.`,
      { confirmLabel: 'Trennen' },
    );
    if (!ok) return;
    const copy = await confirmDialog(`Die Notizen aus dem Ordner auch in den ${builtinStorageName} übernehmen?`, {
      confirmLabel: 'Übernehmen',
      cancelLabel: 'Nicht übernehmen',
    });
    await disconnectFolder(copy);
  }

  /** ⌘F: Suche in „Alle Dokumente“ (dort auch gespeicherte Suchen und Filter). */
  function focusSearch() {
    if (pathname === '/') window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT));
    else navigate('/', { state: { focusSearch: true } });
  }

  const blockItem = (id: BlockTypeId, checked?: boolean): Item => blockEntry(ed, id, checked);
  const byCategory = (cat: BlockCategory) => blockTypes.filter((b) => b.category === cat).map((b) => blockItem(b.id));
  const menus: MenuDef[] = [
    {
      label: 'Mitschrift',
      app: true,
      items: [
        { label: 'Über Mitschrift', action: () => setAbout(true) },
        ...(isTauri ? [{ label: 'Nach Updates suchen …', action: () => void checkForUpdates({ manual: true }) }] : []),
        SEP,
        { label: 'Einstellungen …', shortcut: '⌘,', bind: true, action: () => navigate(isSettingsPath(pathname) ? settingsReturn() : settingsPath()) },
        SEP,
        {
          label: isTauri ? 'Vault' : 'Speicherort',
          submenu: isTauri ? vaultSubmenu() : [
            { label: builtinStorageName, checked: vault.kind === 'browser', action: () => void unlinkFolder() },
            ...(vault.kind === 'folder' ? [{ label: `Ordner „${vault.name}“`, checked: true, action: () => undefined }] : []),
            SEP,
            { label: 'Vaults verwalten …', shortcut: '⇧⌘O', bind: true, action: () => setVaultManagerOpen(true) },
            folderSupported
              ? { label: vault.kind === 'folder' ? 'Anderen Ordner wählen …' : 'Ordner wählen …', action: () => void pickFolder() }
              : { label: 'Ordner wählen (nur Chrome/Edge)', disabled: true },
          ],
        },
        SEP,
        {
          label: 'Erscheinungsbild',
          submenu: [
            { label: 'Hell', checked: theme === 'light', action: () => setTheme('light') },
            { label: 'Dunkel', checked: theme === 'dark', action: () => setTheme('dark') },
            { label: 'Automatisch', checked: theme === 'system', action: () => setTheme('system') },
            SEP,
            { label: 'Mist', checked: theme === 'mist', action: () => setTheme('mist') },
            { label: 'Linen', checked: theme === 'linen', action: () => setTheme('linen') },
            { label: 'Sepia', checked: theme === 'sepia', action: () => setTheme('sepia') },
            SEP,
            { label: 'Graphite', checked: theme === 'graphite', action: () => setTheme('graphite') },
            { label: 'Slate', checked: theme === 'slate', action: () => setTheme('slate') },
            { label: 'Midnight', checked: theme === 'midnight', action: () => setTheme('midnight') },
          ],
        },
      ],
    },
    {
      label: 'Ablage',
      items: [
        { label: 'Neue Notiz', shortcut: '⌥⌘N', bind: true, action: () => void newNote() },
        ...NEW_KINDS.filter((k) => k.kind !== 'text').map((k) => ({ label: k.label, action: () => void newNote({ content: k.content() }) })),
        { label: 'Schnellerfassung …', shortcut: '⌥⌘J', bind: true, action: openCapture },
        { label: 'Dateien verwalten …', action: () => navigate('/dateien') },
        { label: 'Tagesnotiz öffnen', shortcut: '⌥⌘T', bind: true, action: () => void ensureDailyNote().then((n) => navigate(noteHref(n.id))) },
        { label: 'Neue Unterseite', shortcut: '⇧⌥⌘N', bind: true, disabled: !note, action: () => note && void newNote({ parentId: note.id, tags: note.tags }) },
        { label: 'Neuer Ordner …', action: () => openFolderDialog({ parent: null }) },
        {
          label: 'Neue Notiz aus Vorlage',
          submenu: [
            ...builtinTemplates.map((t) => ({ label: t.name, action: () => void newNote(t.init()) })),
            ...(ownTemplates.length ? [SEP, ...ownTemplates.map((t) => ({ label: t.name, action: () => void newNote(t.init()) }))] : []),
          ],
        },
        { label: 'Suchen & Befehle …', shortcut: '⌘K', bind: true, action: togglePalette },
        { label: 'Dokumente durchsuchen …', shortcut: '⌘F', bind: true, action: focusSearch },
        SEP,
        {
          label: 'Exportieren',
          disabled: !note,
          submenu: exportFormatsFor(active?.kind ?? 'text').map((f) => ({ label: f.label, action: () => runExport(f.format) })),
        },
        { label: 'Drucken …', shortcut: '⌘P', bind: true, disabled: !note, action: () => runExport('print') },
        SEP,
        {
          label: 'Importieren',
          submenu: [
            { label: 'Markdown-Dateien …', action: () => void runImport('files') },
            { label: 'Ordner (Obsidian, Notion) …', action: () => void runImport('folder') },
            { label: 'Präsentation (PowerPoint, OpenDocument, Keynote) …', action: () => void runPresentationImport((id) => navigate(noteHref(id))) },
            { label: 'Handschrift (PDF, Xournal++, InkML) …', action: () => void runInkImport().then((id) => id && navigate(noteHref(id))) },
          ],
        },
        { label: 'Backup aller Notizen sichern …', action: runBackup },
        { label: 'Backup einspielen …', action: runRestore },
        SEP,
        {
          label: note?.starred ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen',
          disabled: !note,
          action: () => active?.toggleStar(),
        },
        { label: 'In Ordner verschieben', disabled: !note, submenu: note ? folderMenu([note], allNotes ?? [], folders) : [] },
        { label: 'Als Vorlage verwenden', checked: !!note?.template, disabled: !note, action: () => active?.toggleTemplate() },
        { label: 'Versionsverlauf …', disabled: !note, action: () => active?.openHistory() },
        { label: 'Teilen …', disabled: !note, action: () => note && requestShare(note.id) },
        ...(isTauri && assistantOn ? [{ label: 'Assistent', shortcut: '⌥⌘A', bind: true, action: toggleAssistant }] : []),
        ...(isTauri ? [{ label: 'Frage an der Schreibmarke beantworten', shortcut: '⌥⌘↩', disabled: !ed, action: () => ed && void import('@/connectors/answer').then((m) => m.answerAtCursor(ed)) }] : []),
        { label: 'Notiz löschen …', disabled: !note, action: () => active?.remove() },
      ],
    },
    {
      label: 'Bearbeiten',
      items: [
        // In der App gehen ⌘Z, ⇧⌘Z und ⌘A über die native Menüleiste – dann auch für Eingabefelder (Titel, Suche …).
        {
          label: 'Widerrufen',
          shortcut: '⌘Z',
          disabled: !isTauri && !histEd?.can().undo(),
          action: () => history('undo'),
        },
        {
          label: 'Wiederholen',
          shortcut: '⇧⌘Z',
          disabled: !isTauri && !histEd?.can().redo(),
          action: () => history('redo'),
        },
        SEP,
        { label: 'Ausschneiden', shortcut: '⌘X', action: () => document.execCommand('cut') },
        { label: 'Kopieren', shortcut: '⌘C', action: () => document.execCommand('copy') },
        { label: 'Einsetzen', shortcut: '⌘V', action: () => void pasteInto(ed) },
        {
          label: 'Alles auswählen',
          shortcut: '⌘A',
          disabled: !isTauri && !ed,
          action: () => {
            if (!isTauri) return void ed?.chain().focus().selectAll().run();
            const field = fieldFocused();
            if (field) field.select();
            else if (ed) selectAllBlocks(ed);
          },
        },
        SEP,
        { label: 'Link hinzufügen …', disabled: !hasSelection, action: () => window.dispatchEvent(new Event(OPEN_LINK_EVENT)) },
        { label: 'Auswahl sperren', shortcut: '⌥⌘L', bind: true, disabled: !ed, action: () => ed && void lockSelection(ed) },
        { label: 'Als Begriff ins Glossar …', shortcut: '⇧⌘G', bind: true, disabled: !ed, action: () => ed && termFromSelection(ed) },
      ],
    },
    {
      label: 'Format',
      items: [
        ...markEntries(ed),
        SEP,
        { label: 'Textstil', disabled: !ed, submenu: textStyleEntries(ed) },
        { label: 'Liste', disabled: !ed, submenu: listEntries(ed) },
        { label: 'Ausrichtung', disabled: !ed, submenu: alignEntries(ed) },
        SEP,
        clearFormatEntry(ed),
      ],
    },
    {
      label: 'Einfügen',
      items: [
        ...byCategory('hervorheben'),
        blockItem('toggle'),
        SEP,
        ...byCategory('rich'),
        SEP,
        ...byCategory('interaktiv'),
        SEP,
        ...byCategory('trennlinien'),
        SEP,
        ...byCategory('medien'),
      ],
    },
    {
      label: 'Darstellung',
      items: [
        { label: 'Bearbeitungsmodus', shortcut: '⌃⌘E', bind: true, checked: !!active && !active.learning, disabled: active?.kind !== 'text', action: () => active?.setLearning(false) },
        { label: 'Lernmodus', shortcut: '⌃⌘L', bind: true, checked: !!active?.learning, disabled: active?.kind !== 'text', action: () => active?.setLearning(true) },
        SEP,
        { label: 'Fokus-Modus', shortcut: '⇧⌘F', bind: true, checked: focus.on, action: toggleFocus },
        { label: 'Fokus: Absatz hervorheben', checked: focus.dim, action: toggleFocusDim },
        { label: 'Fokus: Schreibmaschinen-Scroll', checked: focus.typewriter, action: toggleFocusTypewriter },
        SEP,
        // ⌘+/⌘−/⌘0 werden unten von Hand geprüft (Taste statt Code: „+“ liegt je nach Tastatur woanders).
        { label: 'Dokument vergrößern', shortcut: '⌘+', action: zoomIn },
        { label: 'Dokument verkleinern', shortcut: '⌘−', action: zoomOut },
        { label: `Originalgröße${docZoom !== 1 ? ` (jetzt ${Math.round(docZoom * 100)} %)` : ''}`, shortcut: '⌘0', disabled: docZoom === 1, action: resetZoom },
        SEP,
        { label: 'Übersicht', shortcut: '⌃⌘H', bind: true, checked: pathname === '/', action: () => navigate('/') },
        { label: 'Graph-Ansicht', shortcut: '⌃⌘G', bind: true, checked: pathname === '/graph', action: () => navigate('/graph') },
        { label: 'Glossar', shortcut: '⌃⌘B', bind: true, checked: pathname === '/glossar', action: () => navigate('/glossar') },
        { label: 'Kalender', shortcut: '⌃⌘K', bind: true, checked: pathname === '/kalender', action: () => navigate('/kalender') },
        { label: 'Karten wiederholen', shortcut: '⌃⌘R', bind: true, checked: pathname === '/lernen', action: () => navigate('/lernen') },
        ...(isTauri ? [{ label: 'Verbinden', checked: pathname === '/verbinden', action: () => navigate('/verbinden') }] : []),
        { label: 'Begriffe hervorheben', checked: glossaryHighlight, action: () => setHighlight(!glossaryHighlight) },
        SEP,
        { label: 'Präsentieren', shortcut: '⌥⌘P', bind: true, disabled: !active, action: () => active?.present() },
        { label: 'Ab aktueller Stelle präsentieren', shortcut: '⇧⌥⌘P', bind: true, disabled: !active, action: () => active?.present(true) },
        SEP,
        // ⌘B/⇧⌘B werden unten von Hand geprüft: nur, wenn nichts markiert ist (sonst Fett/Zitat im Editor).
        { label: sidebarOpen ? 'Seitenleiste ausblenden' : 'Seitenleiste einblenden', shortcut: '⌘B', action: toggleSidebar },
        {
          label: active && active.kind !== 'text' ? (active.panelOpen ? 'Informationen ausblenden' : 'Informationen einblenden') : active?.panelOpen ? 'Block-Leiste ausblenden' : 'Block-Leiste einblenden',
          shortcut: '⇧⌘B',
          disabled: !active || active.learning,
          action: () => active?.togglePanel(),
        },
        SEP,
        {
          label: 'Code-Theme',
          submenu: codeThemeMeta.map((t) => ({
            label: t.label,
            checked: codeTheme === t.value,
            action: () => setCodeTheme(t.value),
          })),
        },
        SEP,
        {
          label: fullscreen ? 'Vollbildmodus beenden' : 'Vollbildmodus',
          shortcut: '⌃⌘F',
          disabled: !document.fullscreenEnabled,
          action: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()),
        },
      ],
    },
    {
      label: 'Hilfe',
      search: true,
      items: [
        { label: 'Willkommens-Notiz öffnen', action: openWelcome },
        { label: 'Fehler melden oder Idee vorschlagen …', action: openReportDialog },
        { label: 'Über Mitschrift', action: () => setAbout(true) },
      ],
    },
  ];

  // Handy: kein Nachbau der Desktop-Menüs (Bearbeiten, Format, Zoom … gibt es dort per Touch), sondern wenige Abschnitte nach Zweck.
  const pickEntry = (menu: string, label: string) => menus.find((m) => m.label === menu)!.items.find((e): e is Item => e.type !== 'separator' && e.label === label)!;
  const mobileSections: MobileSection[] = [
    {
      items: [
        { label: 'Neue Notiz', action: () => void newNote() },
        ...NEW_KINDS.filter((k) => k.kind !== 'text').map((k) => ({ label: k.label, action: () => void newNote({ content: k.content() }) })),
        { label: 'Tagesnotiz', action: () => void ensureDailyNote().then((n) => navigate(noteHref(n.id))) },
        { label: 'Schnellerfassung', action: openCapture },
        { ...pickEntry('Ablage', 'Neue Notiz aus Vorlage'), label: 'Aus Vorlage' },
      ],
    },
    ...(note && active
      ? [
          {
            title: 'Diese Notiz',
            items: [
              ...(active.kind === 'text' ? [{ label: 'Lernmodus', checked: active.learning, action: () => active.setLearning(!active.learning) }] : []),
              { label: 'Favorit', checked: note.starred, action: () => active.toggleStar() },
              { label: 'Präsentieren', action: () => active.present() },
              pickEntry('Ablage', 'In Ordner verschieben'),
              { label: 'Teilen', action: () => requestShare(note.id) },
              pickEntry('Ablage', 'Exportieren'),
              { label: 'Versionsverlauf', action: () => active.openHistory() },
              { label: 'Löschen …', action: () => active.remove() },
            ],
          },
        ]
      : []),
    {
      title: 'Lernen',
      items: [
        { label: 'Karten wiederholen', action: () => navigate('/lernen') },
        { label: 'Kalender', action: () => navigate('/kalender') },
        { label: 'Glossar', action: () => navigate('/glossar') },
      ],
    },
    {
      title: 'Mehr',
      items: [
        pickEntry('Ablage', 'Importieren'),
        pickEntry('Mitschrift', 'Erscheinungsbild'),
        { label: 'Einstellungen', action: () => navigate(settingsPath()) },
        {
          label: 'Hilfe & Feedback',
          submenu: [
            { label: 'Handbuch', action: () => navigate('/handbuch') },
            { label: 'Fehler melden oder Idee vorschlagen …', action: openReportDialog },
            { label: 'Über Mitschrift', action: () => setAbout(true) },
          ],
        },
      ],
    },
  ];

  const menusRef = useRef(menus);
  menusRef.current = menus;

  // App (Tauri): Menüs in die native Menüleiste – ein Klick schlägt den Eintrag in den aktuellen Daten nach.
  useEffect(() => {
    if (!isTauri) return;
    syncNativeMenu(nativeMenus(menus), (ref) => {
      let entries: MenuEntry[] = menusRef.current[ref[0]]?.items ?? [];
      let item: MenuEntry | undefined;
      for (const i of ref.slice(1)) {
        item = entries[i];
        entries = isItem(item) ? (item.submenu ?? []) : [];
      }
      if (isItem(item)) run(item);
    });
  });
  const activeRef = useRef(active);
  activeRef.current = active;
  const toggleSidebarRef = useRef(toggleSidebar);
  toggleSidebarRef.current = toggleSidebar;

  // Die Suchpalette (⌘K) bekommt alle ausführbaren Menüeinträge mit ihrem Pfad.
  useEffect(() => {
    registerCommandSource(() => paletteCommands(menusRef.current));
  }, []);

  function close() {
    setOpen(null);
    setPath([]);
  }

  function run(item: Item) {
    if (item.disabled || item.submenu) return;
    close();
    item.action?.();
  }

  // Globale Tastenkürzel (nur Einträge mit `bind`).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return;
      // Dokument-Zoom statt Browser-Zoom: nur der Inhalt wird größer, die Leisten bleiben.
      if (!e.altKey) {
        const zoomAction = e.key === '+' || e.key === '=' ? zoomIn : e.key === '-' || e.key === '_' ? zoomOut : e.code === 'Digit0' || e.key === '0' ? resetZoom : null;
        if (zoomAction) {
          e.preventDefault();
          e.stopPropagation();
          zoomAction();
          return;
        }
      }
      // ⌘B / ⇧⌘B: Seitenleisten umschalten – aber nur, wenn weder Text noch Blöcke markiert sind.
      const left = matchesShortcut(e, '⌘B');
      const right = !left && matchesShortcut(e, '⇧⌘B');
      if ((left || right) && nothingSelected(activeRef.current?.editor ?? null)) {
        const note = activeRef.current;
        if (left || (note && !note.learning)) {
          e.preventDefault();
          e.stopPropagation();
          if (left) toggleSidebarRef.current();
          else note?.togglePanel();
          return;
        }
      }
      const hit = menusRef.current.flatMap((m) => allItems(m.items)).find((i) => i.bind && i.shortcut && !i.disabled && matchesShortcut(e, i.shortcut));
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      run(hit);
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- liest immer den aktuellen Stand aus menusRef
  }, []);

  // Offenes Menü: Klick daneben schließt, Pfeiltasten navigieren wie unter macOS.
  useEffect(() => {
    if (open === null) return;
    const onDown = (e: MouseEvent) => {
      if (!barRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      // Im Suchfeld des Hilfe-Menüs steuert das Feld selbst (Tippen, Pfeile, Enter).
      if ((e.target as HTMLElement | null)?.closest?.('.mb-search')) return;
      const menus = menusRef.current;
      const levels: MenuEntry[][] = [menus[open].items];
      for (const i of path.slice(0, -1)) {
        const sub = levels[levels.length - 1][i];
        if (isItem(sub) && sub.submenu) levels.push(sub.submenu);
      }
      const depth = Math.max(0, path.length - 1);
      const list = levels[depth] ?? levels[0];
      const current = path.length ? list[path[depth]] : undefined;

      const step = (dir: 1 | -1) => {
        const n = list.length;
        let i = path.length ? path[depth] : dir === 1 ? -1 : n;
        for (let k = 0; k < n; k++) {
          i = (i + dir + n) % n;
          if (selectable(list[i])) break;
        }
        setPath([...path.slice(0, depth), i]);
      };
      const switchMenu = (dir: 1 | -1) => {
        setOpen((open + dir + menus.length) % menus.length);
        setPath([]);
      };

      switch (e.key) {
        case 'ArrowDown':
          step(1);
          break;
        case 'ArrowUp':
          step(-1);
          break;
        case 'ArrowRight':
          if (isItem(current) && current.submenu && !current.disabled) setPath([...path, current.submenu.findIndex(selectable)]);
          else switchMenu(1);
          break;
        case 'ArrowLeft':
          if (path.length > 1) setPath(path.slice(0, -1));
          else switchMenu(-1);
          break;
        case 'Enter':
        case ' ':
          if (isItem(current) && current.submenu && !current.disabled) setPath([...path, current.submenu.findIndex(selectable)]);
          else if (isItem(current)) run(current);
          break;
        case 'Escape':
          if (path.length > 1) setPath(path.slice(0, -1));
          else close();
          break;
        case 'Tab':
          close();
          return;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run/close sind stabil genug, Menüs kommen aus menusRef
  }, [open, path]);

  const clock = `${now.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })}  ${now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;

  setSettingsActions({ pickFolder: () => void pickFolder(), unlinkFolder: () => void unlinkFolder(), backup: runBackup, restore: runRestore, openWelcome });

  const dialogs = (
    <>
      <AboutDialog open={about} onClose={() => setAbout(false)} />
      {managerOpen && <VaultManager mode="overlay" />}
      <ContextMenuHost />
      <ReportDialogHost />
      {(isTauri || import.meta.env.DEV) && <UpdateNotice />}
    </>
  );

  // In der App übernimmt die Menüleiste von macOS (s. oben). Im Web ist die eigene Leiste ausgeblendet
  // (Einstellungen → Allgemein → Menüleiste); Kürzel, ⌘K-Befehle und Dialoge laufen weiter. Auf dem Handy bleibt der schmale Kopf.
  if (isTauri || (!showMenuBar && !mobile)) return dialogs;

  // Handy: statt der scrollenden Leiste ein Knopf mit Menü-Blatt.
  if (mobile)
    return (
      <>
        <nav className="mb is-mobile" aria-label="Menüleiste">
          <span className="mb-logo" aria-hidden="true" />
          <span className="mb-title is-app">Mitschrift</span>
          <span className="mb-spacer" />
          <MobileMenu sections={mobileSections} commands={() => paletteCommands(menusRef.current)} onRun={(item) => run(item)} />
        </nav>
        {dialogs}
      </>
    );

  return (
    <>
      <nav
        ref={barRef}
        className="mb"
        role="menubar"
        aria-label="Menüleiste"
        // Fokus und Textauswahl im Editor behalten, während das Menü benutzt wird.
        onMouseDown={(e) => e.preventDefault()}
      >
        <span className="mb-logo" aria-hidden="true" />
        {menus.map((m, i) => (
          <div key={m.label} className="mb-root">
            <button
              ref={(el) => (titleRefs.current[i] = el)}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === i}
              className={`mb-title${open === i ? ' is-open' : ''}${m.app ? ' is-app' : ''}`}
              onMouseDown={(e) => {
                if (e.button !== 0) return;
                if (open === i) close();
                else {
                  setOpen(i);
                  setPath([]);
                }
              }}
              onClick={(e) => {
                // Nur Tastatur (Enter/Leertaste auf dem fokussierten Titel) – Maus läuft über mousedown.
                if (e.detail !== 0) return;
                setOpen(i);
                setPath([m.items.findIndex(selectable)]);
              }}
              onMouseEnter={() => {
                if (open !== null && open !== i) {
                  setOpen(i);
                  setPath([]);
                }
              }}
            >
              {m.label}
            </button>
            {open === i && (
              <MenuList
                items={m.items}
                depth={0}
                path={path}
                setPath={setPath}
                onRun={run}
                anchor={titleRefs.current[i]}
                label={m.label}
                header={
                  m.search ? (
                    <MenuSearch
                      commands={() => paletteCommands(menusRef.current)}
                      onPick={(cmd) => {
                        close();
                        cmd.action();
                      }}
                      onClose={close}
                    />
                  ) : undefined
                }
              />
            )}
          </div>
        ))}
        <span className="mb-spacer" />
        <time className="mb-clock" dateTime={now.toISOString()}>
          {clock}
        </time>
      </nav>
      {dialogs}
    </>
  );
}

interface MenuListProps {
  items: MenuEntry[];
  depth: number;
  path: number[];
  setPath: (p: number[]) => void;
  onRun: (item: Item) => void;
  /** Nur für die oberste Ebene: Titel-Knopf, unter dem das Menü erscheint. */
  anchor?: HTMLElement | null;
  label: string;
  /** Inhalt über den Einträgen (Suchfeld im Hilfe-Menü). */
  header?: React.ReactNode;
}

function MenuList({ items, depth, path, setPath, onRun, anchor, label, header }: MenuListProps) {
  const ref = useRef<HTMLUListElement>(null);
  const [pos, setPos] = useState<{ left?: number; flip?: boolean }>({});
  const highlighted = path[depth];

  // Im Fenster halten: oberste Ebene unter dem Titel, Untermenüs notfalls nach links klappen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    if (depth === 0 && anchor) {
      const r = anchor.getBoundingClientRect();
      setPos({ left: Math.max(4, Math.min(r.left, window.innerWidth - w - 4)) });
    } else {
      const parent = el.parentElement!.getBoundingClientRect();
      setPos({ flip: parent.right + w > window.innerWidth - 4 });
    }
  }, [depth, anchor]);

  return (
    <ul
      ref={ref}
      role="menu"
      aria-label={label}
      className={`mb-menu${depth > 0 ? ' is-sub' : ''}${pos.flip ? ' is-flipped' : ''}`}
      style={depth === 0 ? { left: pos.left } : undefined}
      onMouseLeave={() => {
        // Maus verlässt das Menü: Hervorhebung weg – außer ein Untermenü ist offen.
        const cur = items[highlighted];
        if (path.length === depth + 1 && !(isItem(cur) && cur.submenu)) setPath(path.slice(0, depth));
      }}
    >
      {header}
      {items.map((item, i) => {
        if (!isItem(item)) return <li key={`sep-${i}`} role="separator" className="mb-sep" />;
        const isOn = highlighted === i && !item.disabled;
        return (
          <li
            key={item.label}
            role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={item.checked}
            aria-disabled={item.disabled || undefined}
            aria-haspopup={item.submenu ? 'menu' : undefined}
            className={`mb-item${isOn ? ' is-on' : ''}${item.disabled ? ' is-disabled' : ''}`}
            onMouseEnter={() => setPath([...path.slice(0, depth), i])}
            onClick={() => onRun(item)}
          >
            <span className="mb-check" aria-hidden="true">
              {item.checked ? '✓' : ''}
            </span>
            <span className="mb-label">{item.label}</span>
            {item.shortcut && <span className="mb-shortcut">{formatShortcut(item.shortcut)}</span>}
            {item.submenu && <span className="mb-arrow" aria-hidden="true" />}
            {item.submenu && isOn && !item.disabled && (
              <MenuList items={item.submenu} depth={depth + 1} path={path} setPath={setPath} onRun={onRun} label={item.label} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Passt der Eintrag zur Suche? Jedes Wort muss im Namen oder im Menüpfad vorkommen. */
function matchesQuery(cmd: PaletteCommand, words: string[]) {
  const hay = `${cmd.label} ${cmd.path.join(' ')}`.toLocaleLowerCase('de');
  return words.every((w) => hay.includes(w));
}

/**
 * Suchfeld im Hilfe-Menü: durchsucht alle Menüeinträge, wie das Hilfe-Menü unter macOS. Bekommt beim Öffnen den
 * Fokus; ↑/↓ wählen, Enter führt aus, Esc schließt. Danach geht der Fokus dorthin zurück, wo er vorher war.
 */
function MenuSearch({ commands, onPick, onClose }: { commands: () => PaletteCommand[]; onPick: (cmd: PaletteCommand) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      // Nur zurückgeben, wenn der Fokus noch im Suchfeld steht (eine Aktion darf ihn woanders hinsetzen).
      if (before?.isConnected && (!document.activeElement || document.activeElement === document.body || document.activeElement === inputRef.current))
        before.focus({ preventScroll: true });
    };
  }, []);

  const words = query.trim().toLocaleLowerCase('de').split(/\s+/).filter(Boolean);
  const hits = words.length ? commands().filter((c) => matchesQuery(c, words)).slice(0, 12) : [];
  const current = Math.min(active, hits.length - 1);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (hits.length) setActive((current + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === 'Enter') {
      if (hits[current]) onPick(hits[current]);
    } else if (e.key === 'Escape') {
      if (query) setQuery('');
      else onClose();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <>
      <li className="mb-search" role="none" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          type="search"
          placeholder="Menüs durchsuchen"
          aria-label="Menüs durchsuchen"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </li>
      {words.length > 0 && hits.length === 0 && <li className="mb-search-empty">Keine Treffer</li>}
      {hits.map((cmd, i) => (
        <li
          key={[...cmd.path, cmd.label].join('›')}
          role={cmd.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
          aria-checked={cmd.checked}
          className={`mb-item mb-hit${i === current ? ' is-on' : ''}`}
          onMouseEnter={() => setActive(i)}
          onClick={() => onPick(cmd)}
        >
          <span className="mb-check" aria-hidden="true">
            {cmd.checked ? '✓' : ''}
          </span>
          <span className="mb-label">
            {cmd.label}
            <span className="mb-hit-path">{cmd.path.join(' › ')}</span>
          </span>
          {cmd.shortcut && <span className="mb-shortcut">{formatShortcut(cmd.shortcut)}</span>}
        </li>
      ))}
      {words.length > 0 && <li role="separator" className="mb-sep" />}
    </>
  );
}

function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const [status, setStatus] = useState<StorageStatus | null>(null);
  useEffect(() => {
    if (open) void storageStatus().then(setStatus);
  }, [open]);
  const lastBackup = open ? lastBackupAt() : null;
  const vault = useVaultState();

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="mb-about-backdrop" onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div
            className="mb-about"
            role="dialog"
            aria-modal="true"
            aria-label="Über Mitschrift"
            onMouseDown={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', bounce: 0.25, duration: 0.35 }}
          >
            <span className="mb-about-logo" aria-hidden="true" />
            <h2>Mitschrift</h2>
            <p className="mb-about-version">Version {APP_VERSION}</p>
            <p>Notizen mit Lern-Blöcken – Karteikarten, Quiz und Lückentext direkt im Text.</p>
            <p className="mb-about-version">
              <a href="https://creativecommons.org/licenses/by-nc/4.0/deed.de" target="_blank" rel="noreferrer">
                Lizenz: CC BY-NC 4.0
              </a>
            </p>
            {status && (
              <p className="mb-about-storage">
                {vault.kind === 'folder'
                  ? `Speicher: Ordner „${vault.name}“ – jede Notiz liegt dort als Datei.`
                  : status.persisted
                  ? 'Speicher: dauerhaft – der Browser löscht die Notizen nicht von selbst.'
                  : 'Speicher: nicht geschützt – der Browser darf die Notizen bei Platzmangel oder Inaktivität löschen.'}
                {status.usage != null && ` Belegt: ${formatBytes(status.usage)}.`}
                <br />
                {lastBackup ? `Letztes Backup: ${new Date(lastBackup).toLocaleDateString('de-DE')}.` : 'Noch kein Backup gesichert.'}
              </p>
            )}
            <button type="button" className="b-btn" onClick={onClose} autoFocus>
              OK
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function formatBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
