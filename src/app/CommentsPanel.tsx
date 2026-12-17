import type { Editor } from '@tiptap/react';
import { getSideNotes } from '@/editor/sideNotes/model';
import { useEditorTick } from '@/editor/useEditable';

/** Alle Kommentare des Dokuments; ein Klick springt zur markierten Stelle und öffnet ihn. */
export function CommentsPanel({ editor }: { editor: Editor }) {
  useEditorTick(editor);
  const comments = getSideNotes(editor.state)
    .filter((n) => n.comment)
    .sort((a, b) => a.pos - b.pos);

  function open(id: string) {
    const mark = editor.view.dom.querySelector<HTMLElement>(`[data-comment-id="${id}"]`);
    mark?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    mark?.click();
  }

  return (
    <aside className="comments-panel" aria-label="Kommentare">
      <h2>Kommentare</h2>
      {comments.map((c) => (
        <button key={c.id} type="button" className="comments-item" onClick={() => open(c.id)}>
          {c.quote && <q>{c.quote}</q>}
          <span>{c.title || c.body || 'Ohne Text'}</span>
        </button>
      ))}
      {!comments.length && <p>Noch keine Kommentare. Markiere Text und drücke ⌥⌘M.</p>}
    </aside>
  );
}
