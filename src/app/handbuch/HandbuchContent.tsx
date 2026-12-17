import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Editor } from '@tiptap/react';
import { NoteEditor } from '@/editor/NoteEditor';
import { sideNotesKey } from '@/editor/sideNotes/model';
import { HandbuchCards, HandbuchFigure, HandbuchTry } from './nodes';
import type { HandbuchSideNote } from './registry';

const extensions = [HandbuchCards, HandbuchFigure, HandbuchTry];
/** Gespeichert wird nichts – beim Verlassen der Seite ist wieder der Originaltext da. */
const discard = () => {};

/** Position des obersten Blocks, der `anchor` enthält – Randnotizen hängen an Blöcken, nicht an Zeichen. */
function blockWith(editor: Editor, anchor: string): number | null {
  let found: number | null = null;
  editor.state.doc.forEach((node, offset) => {
    if (found === null && node.textContent.includes(anchor)) found = offset;
  });
  return found;
}

/** Bereich eines Textstücks innerhalb eines Textknotens (für die Kommentar-Markierung). */
function textRange(editor: Editor, text: string): { from: number; to: number } | null {
  let range: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    const i = range || !node.isText ? -1 : (node.text ?? '').indexOf(text);
    if (i >= 0) range = { from: pos + i, to: pos + i + text.length };
    return !range;
  });
  return range;
}

interface HandbuchContentProps {
  doc: object;
  learning: boolean;
  sideNotes?: HandbuchSideNote[];
  onEditor?: (editor: Editor | null) => void;
}

/** Eine Handbuch-Seite im selben Editor wie jede Notiz. */
export function HandbuchContent({ doc, learning, sideNotes, onEditor }: HandbuchContentProps) {
  const navigate = useNavigate();
  const [content] = useState(() => JSON.stringify(doc));
  const [editor, setEditor] = useState<Editor | null>(null);

  useEffect(() => onEditor?.(editor), [editor, onEditor]);

  // Beispiel-Randnotizen erst nach dem Laden anlegen: ihre Position ergibt sich aus dem fertigen Dokument.
  // Kommentare bekommen ihre Markierung im selben Schritt – eine Markierung ohne Notiz räumt der Editor sofort weg.
  useEffect(() => {
    if (!editor || !sideNotes) return;
    for (const { anchor, ...note } of sideNotes) {
      const pos = blockWith(editor, anchor);
      if (pos === null) continue;
      const tr = editor.state.tr.setMeta(sideNotesKey, { type: 'add', note: { ...note, pos, dy: 0 } }).setMeta('addToHistory', false);
      const range = note.comment && note.quote ? textRange(editor, note.quote) : null;
      if (range && editor.schema.marks.comment) tr.addMark(range.from, range.to, editor.schema.marks.comment.create({ id: note.id }));
      editor.view.dispatch(tr);
    }
  }, [editor, sideNotes]);

  // Interne Handbuch-Links (/handbuch/…) clientseitig öffnen statt vollem Seiten-Reload.
  function onClick(e: React.MouseEvent) {
    const a = (e.target as HTMLElement).closest?.('a[href^="/handbuch"]');
    const href = a?.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    navigate(href);
  }

  return (
    <div className="handbuch-content" onClick={onClick}>
      <NoteEditor content={content} onChange={discard} learning={learning} onEditorReady={setEditor} extensions={extensions} />
    </div>
  );
}
