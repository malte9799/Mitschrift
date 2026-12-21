import { Icon } from '@/ui/Icon';
import { isTauri } from '@/platform';
import { CTX_SEP, showContextMenu, type CtxEntry } from '@/ui/contextMenu';
import type { ActiveNote } from './activeNote';
import { toggleFocus, useFocus } from './focusMode';
import { setShellView, useShellView } from './shellView';

/** Menüzeilen, die man unter „Anpassen“ ausblenden kann. */
const optional = [
  ['/aufgaben', 'Aufgaben'],
  ['/kalender', 'Kalender'],
  ['/lernen', 'Lernen'],
  ['/glossar', 'Glossar'],
  ['/handbuch', 'Handbuch'],
  // „Verbinden“ gibt es nur in der App (in der Entwicklung auch im Browser).
  ...(isTauri || import.meta.env.DEV ? [['/verbinden', 'Verbinden'] as const] : []),
] as const;

function Caret({ label, entries }: { label: string; entries: () => CtxEntry[] }) {
  return (
    <button type="button" className="icon-btn menu-caret" aria-label={label} title={label} aria-haspopup="menu" onClick={(e) => showContextMenu(e, entries())}>
      <Icon name="chevron" />
    </button>
  );
}

/** Pfeil neben dem Knopf der linken Seitenleiste. */
export function SidebarMenu() {
  const { left, docs, hidden } = useShellView();
  const focus = useFocus();
  return (
    <Caret
      label="Optionen der Seitenleiste"
      entries={() => [
        { label: focus.on ? 'Fokusmodus beenden' : 'Fokusmodus aktivieren', action: toggleFocus },
        CTX_SEP,
        { label: 'Zeigen', disabled: true },
        { label: 'Ordner', checked: left === 'list' && docs === 'folders', action: () => setShellView({ left: 'list', docs: 'folders' }) },
        { label: 'Dokumente', checked: left === 'list' && docs === 'all', action: () => setShellView({ left: 'list', docs: 'all' }) },
        { label: 'Gliederung', checked: left === 'outline', action: () => setShellView({ left: 'outline' }) },
        CTX_SEP,
        {
          label: 'Anpassen',
          submenu: optional.map(([path, label]) => ({
            label,
            checked: !hidden.includes(path),
            action: () => setShellView({ hidden: hidden.includes(path) ? hidden.filter((p) => p !== path) : [...hidden, path] }),
          })),
        },
      ]}
    />
  );
}

/** Pfeil neben dem Präsentieren-Knopf einer Präsentation oder Handschrift. */
export function PresentMenu({ note }: { note: ActiveNote }) {
  return (
    <Caret
      label="Weitere Präsentationsoptionen"
      entries={() => [
        { label: 'Ab Anfang', action: () => note.present() },
        { label: note.kind === 'ink' ? 'Ab dieser Seite' : 'Ab dieser Folie', action: () => note.present(true) },
        ...(note.presentDeck ? [{ label: 'Mit Referentenansicht', action: () => note.presentDeck?.('slide', true) }] : []),
      ]}
    />
  );
}

/** Pfeil neben dem Knopf der rechten Leiste: was sie zeigt. */
export function PanelMenu({ note }: { note: ActiveNote }) {
  const { right } = useShellView();
  const show = (view: 'inspector' | 'comments') => {
    setShellView({ right: view });
    if (!note.panelOpen) note.togglePanel();
  };
  return (
    <Caret
      label="Optionen der rechten Leiste"
      entries={() => [
        { label: 'Blöcke & Format', checked: right === 'inspector', action: () => show('inspector') },
        { label: 'Kommentare', checked: right === 'comments', action: () => show('comments') },
      ]}
    />
  );
}
