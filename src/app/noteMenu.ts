import type { Note } from '@/storage';
import { confirmDialog } from '@/ui/Dialog';
import { CTX_SEP, type CtxEntry } from '@/ui/contextMenu';
import { createNote, deleteNote, toggleStar, trashManyMessage, trashMessage } from './actions';
import { folderMenu } from './folderActions';
import { ancestorsOf, noteHref } from './noteLinks';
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
    { label: 'In Ordner verschieben', submenu: folderMenu([n], notes ?? [], folders) },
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

interface NotesMenuOptions {
  navigate: (to: string) => void;
  notes: Note[];
  folders: string[];
  /** Nach dem Löschen: Auswahl aufheben. */
  onTrashed: () => void;
}

/** Kontextmenü für mehrere ausgewählte Notizen: nur, was für alle zusammen geht, jeweils mit Anzahl. */
export function notesMenu(picked: Note[], { navigate, notes, folders, onTrashed }: NotesMenuOptions): CtxEntry[] {
  const count = picked.length;
  const ids = new Set(picked.map((n) => n.id));
  const allStarred = picked.every((n) => n.starred);
  // Unterseiten ausgewählter Eltern wandern mit, statt einzeln umzuziehen (wie beim Ziehen).
  const moving = picked.filter((n) => !ancestorsOf(n.id, notes).some((a) => ids.has(a.id)));
  return [
    {
      label: `${count} in neuen Tabs öffnen`,
      action: () => {
        for (const n of picked) openInNewTab(noteHref(n.id), window.location.pathname);
        navigate(noteHref(picked[0].id));
      },
    },
    {
      label: allStarred ? `${count} aus Favoriten entfernen` : `${count} zu Favoriten`,
      action: () =>
        void (async () => {
          for (const n of picked) if (!!n.starred === allStarred) await toggleStar(n.id, !allStarred);
        })(),
    },
    { label: `${count} in Ordner verschieben`, submenu: folderMenu(moving, notes, folders) },
    CTX_SEP,
    {
      label: `${count} in den Papierkorb …`,
      danger: true,
      action: () =>
        void (async () => {
          const hasChildren = notes.some((c) => c.parentId && ids.has(c.parentId) && !ids.has(c.id));
          if (!(await confirmDialog(trashManyMessage(count, hasChildren), { confirmLabel: 'In den Papierkorb' }))) return;
          for (const n of picked) await deleteNote(n.id);
          onTrashed();
          if (picked.some((n) => window.location.pathname.endsWith(noteHref(n.id)))) navigate('/');
        })(),
    },
  ];
}
