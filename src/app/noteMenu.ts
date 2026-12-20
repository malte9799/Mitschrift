import type { Note } from '@/storage';
import { confirmDialog } from '@/ui/Dialog';
import { CTX_SEP, type CtxEntry } from '@/ui/contextMenu';
import { createNote, deleteNote, toggleStar, trashMessage } from './actions';
import { folderMenu } from './folderActions';
import { noteHref } from './noteLinks';
import { requestShare } from './shareStore';
import { openInNewTab } from './tabs';

interface NoteMenuOptions {
  navigate: (to: string) => void;
  /** Alle Notizen – für den Hinweis, dass Unterseiten erhalten bleiben. */
  notes: Note[] | null | undefined;
  /** Vorhandene Ordner, für „In Ordner verschieben“. */
  folders: string[];
  /** Eigenes „Unterseite hinzufügen“ (z. B. Seitenleiste klappt den Elternknoten auf). */
  addChild?: () => void;
  /** Eigenes Löschen samt Rückfrage. */
  remove?: () => void;
}

/** Kontextmenü einer Notiz (Seitenleiste, Übersicht): öffnen, Unterseite, Favorit, Papierkorb. */
export function noteMenu(n: Note, { navigate, notes, folders, addChild, remove }: NoteMenuOptions): CtxEntry[] {
  const href = noteHref(n.id);
  return [
    { label: 'Öffnen', action: () => navigate(href) },
    { label: 'In neuem Tab öffnen', action: () => navigate(openInNewTab(href, window.location.pathname)) },
    {
      label: 'Unterseite hinzufügen',
      action:
        addChild ??
        (() =>
          void createNote({ parentId: n.id, tags: n.tags }).then((child) => {
            navigate(noteHref(child.id));
          })),
    },
    { label: n.starred ? 'Aus Favoriten entfernen' : 'Zu Favoriten', action: () => void toggleStar(n.id, !n.starred) },
    { label: 'In Ordner verschieben', submenu: folderMenu(n, notes ?? [], folders) },
    { label: 'Teilen …', action: () => (navigate(href), requestShare(n.id)) },
    CTX_SEP,
    {
      label: 'In den Papierkorb …',
      danger: true,
      action:
        remove ??
        (() =>
          void (async () => {
            const hasChildren = !!notes?.some((c) => c.parentId === n.id);
            if (!(await confirmDialog(trashMessage(n.title, hasChildren), { confirmLabel: 'In den Papierkorb' }))) return;
            await deleteNote(n.id);
            if (window.location.pathname.endsWith(href)) navigate('/');
          })()),
    },
  ];
}
