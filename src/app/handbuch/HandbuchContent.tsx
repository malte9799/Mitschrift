import { useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { useNavigate } from 'react-router-dom';
import { noteExtensions } from '@/editor/extensions';
import { HandbuchCards, HandbuchFigure } from './nodes';
import { GlossaryHover } from '@/glossary/GlossaryHover';

/** Gesamten Seiteninhalt als gesperrten Bereich (ohne Rahmen): eigene Änderungen sind darin markiert. */
function locked(doc: object): object {
  const content = (doc as { content?: unknown[] }).content ?? [];
  return { type: 'doc', content: [{ type: 'revision', attrs: { lock: true, base: content }, content }] };
}

/**
 * Handbuch-Seiten im Korrektur-Modus: der Text ist bearbeitbar zum Ausprobieren, jede Änderung ist wie bei
 * einer Sperre markiert (Rahmen und Schloss sind hier ausgeblendet). Gespeichert wird nichts – beim Verlassen
 * der Seite ist wieder der Originaltext da.
 */
export function HandbuchContent({ doc }: { doc: object }) {
  const navigate = useNavigate();
  const rootRef = useRef<HTMLDivElement>(null);
  const editor = useEditor(
    {
      editable: true,
      immediatelyRender: true,
      extensions: [...noteExtensions, HandbuchCards, HandbuchFigure],
      content: locked(doc),
    },
    [doc],
  );

  // Interne Handbuch-Links (/handbuch/…) clientseitig öffnen statt vollem Seiten-Reload.
  function onClick(e: React.MouseEvent) {
    const a = (e.target as HTMLElement).closest?.('a[href^="/handbuch"]');
    const href = a?.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    navigate(href);
  }

  if (!editor) return null;
  return (
    <div ref={rootRef} className="c-editor handbuch-content" onClick={onClick}>
      <div className="c-editor-body">
        <EditorContent editor={editor} />
      </div>
      <GlossaryHover editor={editor} />
    </div>
  );
}
