import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BubbleMenu } from '@tiptap/react/menus';
import type { Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { Icon, type IconName } from '@/ui/Icon';
import { openTermDialog } from '@/glossary/store';
import { guessTerm } from '@/glossary/match';
import { commentSelection } from './sideNotes/CommentMark';
import { normalizeHrefInput } from '@/lib/url';
import { formatShortcut } from '@/ui/shortcut';
import { isTauri } from '@/platform';
import { insertInlineMath } from './math/MathNodes';
import { highlightOf, toggleHighlight } from './highlight';
import { MorePanel, NoteLinkPanel } from './ToolbarPanels';
import { ColorBar } from './ColorBar';

interface ToolbarProps {
  editor: Editor;
}

/** Event, mit dem z. B. der Format-Tab das Link-Eingabefeld der Toolbar öffnet. */
export const OPEN_LINK_EVENT = 'mitschrift:open-link';

/** Setzt/entfernt einen Link auf der aktuellen Auswahl. Leerer Wert entfernt ihn. */
export function applyLink(editor: Editor, url: string) {
  const href = url.trim();
  if (!href) {
    editor.chain().focus().extendMarkRange('link').unsetLink().run();
    return;
  }
  const safe = normalizeHrefInput(href);
  if (!safe) return; // z. B. javascript: – wird nicht gesetzt
  editor.chain().focus().extendMarkRange('link').setLink({ href: safe }).run();
}

/** Markierten Text als Glossar-Begriff anlegen – „Domain Name System (DNS)“ wird gleich aufgeteilt. */
export function termFromSelection(editor: Editor) {
  const { from, to } = editor.state.selection;
  const text = editor.state.doc.textBetween(from, to, ' ').trim();
  openTermDialog(text ? guessTerm(text) : {});
}

const marks: { name: string; icon: IconName; label: string; shortcut: string; toggle: (e: Editor) => void }[] = [
  { name: 'bold', icon: 'bold', label: 'Fett', shortcut: '⌘B', toggle: (e) => e.chain().focus().toggleBold().run() },
  { name: 'italic', icon: 'italic', label: 'Kursiv', shortcut: '⌘I', toggle: (e) => e.chain().focus().toggleItalic().run() },
  { name: 'underline', icon: 'underline', label: 'Unterstrichen', shortcut: '⌘U', toggle: (e) => e.chain().focus().toggleUnderline().run() },
  { name: 'strike', icon: 'strike', label: 'Durchgestrichen', shortcut: '⇧⌘S', toggle: (e) => e.chain().focus().toggleStrike().run() },
  { name: 'code', icon: 'code', label: 'Inline-Code', shortcut: '⌘E', toggle: (e) => e.chain().focus().toggleCode().run() },
];

const TOOLBAR_KEY = 'textToolbar';

type Panel = 'noteLink' | 'more' | null;

/** Format-Popover bei Textauswahl: Markieren | Auszeichnungen | Link, Notiz, Formel | Kommentar | Mehr. */
export function Toolbar({ editor }: ToolbarProps) {
  const [linkMode, setLinkMode] = useState(false);
  const [linkValue, setLinkValue] = useState('');
  const [panel, setPanel] = useState<Panel>(null);
  const [colorMode, setColorMode] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function openLink() {
    setPanel(null);
    setLinkValue((editor.getAttributes('link').href as string | undefined) ?? '');
    setLinkMode(true);
  }

  useEffect(() => {
    window.addEventListener(OPEN_LINK_EVENT, openLink);
    return () => window.removeEventListener(OPEN_LINK_EVENT, openLink);
  });

  useEffect(() => {
    if (linkMode) inputRef.current?.focus();
  }, [linkMode]);

  useEffect(() => {
    const close = () => {
      setLinkMode(false);
      setColorMode(false);
      setPanel(null);
    };
    editor.on('selectionUpdate', close);
    return () => {
      editor.off('selectionUpdate', close);
    };
  }, [editor]);

  // Die Leiste wechselt ihren Inhalt und damit ihre Breite – neu ausrichten, sonst springt sie erst beim nächsten Klick.
  useLayoutEffect(() => {
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(TOOLBAR_KEY, 'updatePosition'));
  }, [editor, linkMode, colorMode]);

  const preventFocusLoss = (e: React.MouseEvent) => e.preventDefault();
  // Auch Klicks neben die Knöpfe (Lücken, Trenner, Rand) dürfen dem Editor den Fokus nicht nehmen – sonst verschwindet die Leiste.
  const keepEditorFocus = (e: React.MouseEvent) => {
    if (!(e.target as HTMLElement).closest('input, label')) e.preventDefault();
  };
  const done = () => setPanel(null);

  const button = (label: string, icon: IconName, onClick: () => void, active = false, shortcut?: string, className = '') => (
    <button
      type="button"
      className={`${className}${active ? ' active' : ''}`}
      onMouseDown={preventFocusLoss}
      onClick={onClick}
      aria-label={label}
      title={shortcut ? `${label} (${formatShortcut(shortcut)})` : label}
    >
      <Icon name={icon} />
    </button>
  );
  const toggle = (p: Panel) => () => setPanel(panel === p ? null : p);

  return (
    <BubbleMenu
      editor={editor}
      pluginKey={TOOLBAR_KEY}
      className="c-editor-toolbar"
      onMouseDown={keepEditorFocus}
      // Bei markierten Tabellenzellen Platz für den Spaltengriff lassen, der über der Tabelle sitzt.
      options={{ placement: 'top', offset: () => (editor.state.selection instanceof CellSelection ? 22 : 8) }}
      // Nur bei Textauswahl – nicht, wenn ein ganzer Block (Diagramm, Quiz, Bild …) markiert ist.
      shouldShow={({ state, from, to, view }) =>
        from !== to &&
        !(state.selection instanceof NodeSelection) &&
        editor.isEditable &&
        (view.hasFocus() || !!document.activeElement?.closest('.c-editor-toolbar'))
      }
    >
      {linkMode ? (
        <form
          className="c-editor-toolbar-link"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink(editor, linkValue);
            setLinkMode(false);
          }}
        >
          <Icon name="link" />
          <input
            ref={inputRef}
            value={linkValue}
            placeholder="Link einfügen …"
            onChange={(e) => setLinkValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setLinkMode(false);
                editor.commands.focus();
              }
            }}
          />
          <button type="submit" aria-label="Übernehmen">
            <Icon name="check" />
          </button>
        </form>
      ) : colorMode ? (
        <ColorBar editor={editor} back={() => setColorMode(false)} />
      ) : (
        <>
          {button('Markieren', 'marker', () => toggleHighlight(editor), !!highlightOf(editor), '⇧⌘H')}
          {button('Farben wählen', 'chevron', () => { setPanel(null); setColorMode(true); }, false, undefined, 'is-chevron')}
          {marks.map((m) => (
            <Fragment key={m.name}>{button(m.label, m.icon, () => m.toggle(editor), editor.isActive(m.name), m.shortcut)}</Fragment>
          ))}
          <span className="c-editor-toolbar-sep" />
          {button('Link', 'link', openLink, editor.isActive('link'))}
          {button('Notiz verlinken', 'at', toggle('noteLink'), panel === 'noteLink')}
          {button('Als Formel', 'sqrt', () => insertInlineMath(editor), false, '⇧⌘M')}
          <span className="c-editor-toolbar-sep" />
          {button('Kommentieren', 'commentPlus', () => commentSelection(editor), false, '⌥⌘M')}
          {isTauri && button('Frage beantworten (KI)', 'sparkle', () => void import('@/connectors/answer').then((m) => m.answerAtCursor(editor)), false, '⌥⌘↩')}
          <span className="c-editor-toolbar-sep" />
          {button('Mehr', 'sliders', toggle('more'), panel === 'more')}
          {panel === 'noteLink' && <NoteLinkPanel editor={editor} done={done} />}
          {panel === 'more' && <MorePanel editor={editor} done={done} onGlossary={() => termFromSelection(editor)} />}
        </>
      )}
    </BubbleMenu>
  );
}
