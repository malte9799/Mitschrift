import { Suspense, lazy, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { rememberReturn } from './settingsNav';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { MenuBar } from './MenuBar';
import { dedupeTags, purgeOldTrash } from './actions';
import { seedDebugDocs } from '@/debug/debugDocs';
import { AccountHost } from '@/account';
import { DialogHost, alertDialog } from '@/ui/Dialog';
import { isTauri } from '@/platform';
import { TermDialogHost } from '@/glossary/TermDialog';
import { EventDialogHost } from './EventDialog';
import { CaptureDialogHost } from './CaptureDialog';
import { FolderDialogHost } from './FolderDialog';
import { CommandPalette } from './CommandPalette';
import { installWheelZoom } from './docZoom';
import { NAVIGATE_EVENT } from './noteLinks';
import { importLibraryFromHash } from '@/blocks/whiteboard/library';
import { ConflictHost } from './ConflictHost';
import { onExternalChange, onStorageError } from '@/storage/changes';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { notifyTagsChanged } from '@/hooks/useTags';
import { reloadTerms } from '@/glossary/store';
import { reloadEvents } from './eventStore';
import { getVaultState } from '@/storage/vault';
import { KeychainBanner } from './KeychainBanner';
import { VaultImportBanner } from './VaultImportBanner';
import { setFocusOn, useFocus } from './focusMode';
import { useConnectorConfig } from '@/connectors/config';

// Konnektoren gibt es nur in der App – im Browser wird ihr Code nie geladen (außer auf dem Dev-Server, für die Ansicht).
const AssistantHost = lazy(() => import('@/connectors/assistant/Assistant').then((m) => ({ default: m.AssistantHost })));

const COLLAPSED_KEY = 'mitschrift-sidebar-collapsed';

export interface LayoutContext {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
}

/** Grundgerüst: Menüleiste oben, linke Notizleiste + Inhalt. */
export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) !== '1' && window.innerWidth > 860;
    } catch {
      return true;
    }
  });

  const navigate = useNavigate();
  const focus = useFocus();
  // Beta: in der App nur mit Schalter (Verbinden → KI in Mitschrift), im Browser nur auf dem Dev-Server zur Ansicht.
  const { assistant } = useConnectorConfig();
  const showAssistant = isTauri ? assistant : import.meta.env.DEV;
  const { pathname } = useLocation();
  // Rückweg aus den Einstellungen (Esc, ⌘,).
  useEffect(() => rememberReturn(pathname), [pathname]);

  // Esc beendet den Fokus-Modus – aber nicht, wenn Esc gerade ein Menü oder einen Dialog schließt.
  useEffect(() => {
    if (!focus.on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.b-pop, [role="dialog"], .cmdk, .dialog-backdrop')) return;
      setFocusOn(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus.on]);

  useEffect(() => {
    // Neue Installationen starten ohne Tags; nur der Dev-Server legt seine Debug-Notizen an.
    void seedDebugDocs();
    // Einmalige Pflege: Tags mit gleichem Namen zusammenführen (sonst doppelt in der Gruppierung).
    void dedupeTags();
    void purgeOldTrash();
    if (isTauri) void import('@/connectors/init').then((m) => m.initConnectors());
  }, []);

  // Notiz-Ordner von außen geändert (anderes Programm, anderer Tab, Sync-Dienst): Ansichten neu laden.
  useEffect(
    () =>
      onExternalChange((c) => {
        if (c.notes.length) notifyNotesChanged();
        if (c.tags) notifyTagsChanged();
        if (c.terms) void reloadTerms();
        if (c.events) void reloadEvents();
      }),
    [],
  );

  // Strg/⌘ + Mausrad bzw. Pinch zoomt nur das Dokument, nicht die ganze Seite.
  useEffect(installWheelZoom, []);

  // Schreiben in den Ordner fehlgeschlagen – einmal melden, nicht bei jedem Tastendruck.
  useEffect(() => {
    let shown = false;
    return onStorageError(() => {
      if (shown) return;
      shown = true;
      const message =
        getVaultState().kind === 'folder'
          ? 'Mitschrift konnte nicht in den Notiz-Ordner schreiben. Vielleicht wurde er verschoben oder der Zugriff entzogen. ' +
            'Deine letzten Änderungen sind noch nicht gesichert. Lade die Seite neu, um den Zugriff wieder zu erlauben.'
          : 'Mitschrift konnte deine letzten Änderungen nicht im Browser speichern – vielleicht ist der Speicher voll. ' +
            'Es wird automatisch erneut versucht. Schließe das Fenster nicht, solange der Punkt neben dem Titel rot ist.';
      void alertDialog(message).then(() => {
        shown = false;
      });
    });
  }, []);

  // Rückweg von libraries.excalidraw.com („Zu Excalidraw hinzufügen“) – beim Laden und bei weiteren Klicks.
  useEffect(() => {
    const onHash = () => void importLibraryFromHash();
    onHash();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Interne Links im Editor navigieren über dieses Event.
  useEffect(() => {
    const onNavigate = (e: Event) => navigate((e as CustomEvent<string>).detail);
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => window.removeEventListener(NAVIGATE_EVENT, onNavigate);
  }, [navigate]);

  // Nur bewusstes Umschalten merken – nicht das automatische Zuklappen auf schmalen Fenstern.
  const toggleSidebar = () =>
    setSidebarOpen((o) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, o ? '1' : '0');
      } catch {
        /* ignorieren */
      }
      return !o;
    });

  return (
    <div className={`app${sidebarOpen ? ' has-sidebar' : ''}${focus.on ? ` is-focus${focus.dim ? ' is-focus-dim' : ''}` : ''}`}>
      <MenuBar sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} onToggle={toggleSidebar} />
      <div className="app-main">
        {focus.on && (
        <button type="button" className="focus-exit" onClick={() => setFocusOn(false)} title="Fokus-Modus beenden (Esc)">
          Fokus beenden · Esc
        </button>
      )}
        <TopBar sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />
        <div className="app-page">
          <Outlet context={{ sidebarOpen, toggleSidebar } satisfies LayoutContext} />
        </div>
      </div>
      <TermDialogHost />
      <EventDialogHost />
      <CaptureDialogHost />
      <FolderDialogHost />
      <CommandPalette />
      {showAssistant && (
        <Suspense fallback={null}>
          <AssistantHost />
        </Suspense>
      )}
      <ConflictHost />
      <AccountHost />
      <DialogHost />
      <VaultImportBanner />
      <KeychainBanner />
    </div>
  );
}
