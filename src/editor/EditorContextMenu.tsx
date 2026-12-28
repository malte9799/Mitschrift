import { useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { CTX_SEP, clipboardEntries, linkEntries, rightClickInSelection, showContextMenu, type CtxEntry } from '@/ui/contextMenu';
import { tableContextEntries } from '@/blocks/table/tableActions';
import { getBlockSelection, setBlockSelection } from './BlockSelection';
import { deleteUnits, outermost, unitAt } from './blockUnits';
import { alignEntries, clearFormatEntry, listEntries, markEntries, textStyleEntries } from './formatMenu';
import { OPEN_LINK_EVENT, termFromSelection } from './Toolbar';
import { revisionEntries } from '@/blocks/revision/RevisionView';
import { lockCount, lockSelection } from '@/blocks/revision/lock';

/**
 * Rechtsklick im Editor: Zwischenablage, Format, Link/Glossar und Block-Aktionen.
 *
 * Rechtsklick in markierten Text zeigt das Menü des Systems (Schreibtools, Nachschlagen, Rechtschreibung …) –
 * formatieren lässt sich dann über die Leiste über der Markierung. Sonst springt die Schreibmarke an die
 * Klickstelle; in einer Block-Auswahl bleibt sie, und die Block-Aktionen gelten allen markierten Blöcken.
 */
export function EditorContextMenu({ editor, learning }: { editor: Editor; learning: boolean }) {
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;

    function onContextMenu(e: MouseEvent) {
      const target = e.target instanceof Element ? e.target : null;
      // Eigene Eingabefelder in Blöcken (Quiz, Lücke, Tabelle …) behandelt der allgemeine Rückfall.
      if (!target || target.closest('input, textarea, [data-own-contextmenu]')) return;
      // Markierter Text → System-Menü; Lernmodus/gesperrt → allgemeiner Rückfall (Links, sonst nichts).
      if (rightClickInSelection() || !editor.isEditable || learning) return;
      const link = target.closest<HTMLAnchorElement>('a[href]');
      const linkPart: CtxEntry[] = link ? [...linkEntries(link.href), CTX_SEP] : [];

      placeCaret(editor, e);
      const blocks = getBlockSelection(editor.state);
      const hasText = !editor.state.selection.empty;
      const targets = blocks.length ? blocks : cursorUnit(editor);
      const n = outermost(editor.state.doc, targets).length;

      showContextMenu(e, [
        ...linkPart,
        ...clipboardEntries(hasText, editor),
        CTX_SEP,
        { label: 'Format', submenu: markEntries(editor) },
        { label: 'Textstil', submenu: textStyleEntries(editor) },
        { label: 'Liste', submenu: listEntries(editor) },
        { label: 'Ausrichtung', submenu: alignEntries(editor) },
        clearFormatEntry(editor),
        CTX_SEP,
        ...(blocks.length ? [] : tableContextEntries(editor)),
        CTX_SEP,
        { label: 'Link hinzufügen …', disabled: !hasText || blocks.length > 0, action: () => window.dispatchEvent(new Event(OPEN_LINK_EVENT)) },
        { label: 'Als Begriff ins Glossar …', shortcut: '⇧⌘G', disabled: !hasText, action: () => termFromSelection(editor) },
        CTX_SEP,
        ...lockEntries(editor),
        CTX_SEP,
        { label: n > 1 ? `${n} Blöcke duplizieren` : 'Block duplizieren', disabled: !n, action: () => duplicateUnits(editor, targets) },
        { label: n > 1 ? `${n} Blöcke löschen` : 'Block löschen', danger: true, disabled: !n, action: () => removeUnits(editor, targets) },
      ]);
    }

    dom.addEventListener('contextmenu', onContextMenu);
    return () => dom.removeEventListener('contextmenu', onContextMenu);
  }, [editor, learning]);

  return null;
}

/** Klick außerhalb der Auswahl: Schreibmarke an die Klickstelle, Block-Auswahl aufheben. */
function placeCaret(editor: Editor, e: MouseEvent) {
  const { view, state } = editor;
  const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
  if (!hit) return;
  const pos = hit.pos;
  const blocks = getBlockSelection(state);
  const inBlocks = blocks.some((p) => {
    const node = state.doc.nodeAt(p);
    return !!node && p <= pos && pos < p + node.nodeSize;
  });
  if (inBlocks) return;
  const { from, to, empty } = state.selection;
  if (!empty && pos >= from && pos <= to) return;
  if (blocks.length) setBlockSelection(editor, []);
  const next = editor.state;
  view.dispatch(next.tr.setSelection(TextSelection.near(next.doc.resolve(Math.min(pos, next.doc.content.size)))));
  view.focus();
}

/** Block unter der Schreibmarke (als Liste für die Block-Aktionen). */
function cursorUnit(editor: Editor): number[] {
  const unit = unitAt(editor.state.doc, editor.state.selection.from);
  return unit ? [unit.pos] : [];
}

function duplicateUnits(editor: Editor, positions: number[]) {
  const { state } = editor;
  const units = outermost(state.doc, positions).sort((a, b) => b.pos - a.pos);
  const tr = state.tr;
  // Von hinten nach vorn: jede Kopie direkt hinter ihr Original, frühere Positionen bleiben gültig.
  for (const u of units) tr.insert(u.pos + u.node.nodeSize, u.node.copy(u.node.content));
  editor.view.dispatch(tr.scrollIntoView());
}

function removeUnits(editor: Editor, positions: number[]) {
  if (getBlockSelection(editor.state).length) setBlockSelection(editor, []);
  editor.view.dispatch(deleteUnits(editor.state.tr, positions).scrollIntoView());
  editor.view.focus();
}

/** Sperren: ohne Sperre „Sperren“, innerhalb einer Sperre deren Aktionen. */
function lockEntries(editor: Editor): CtxEntry[] {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name === 'revision' && n.attrs.lock) return [{ label: 'Gesperrt', submenu: revisionEntries(editor, $from.before(d)) }];
  }
  const n = lockCount(editor);
  return [{ label: n > 1 ? `${n} Blöcke sperren` : 'Sperren', disabled: n === 0, action: () => void lockSelection(editor) }];
}
