import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NoteEditor } from '@/editor/NoteEditor';
import { HandbuchCards, HandbuchFigure } from './nodes';

const extensions = [HandbuchCards, HandbuchFigure];
/** Gespeichert wird nichts – beim Verlassen der Seite ist wieder der Originaltext da. */
const discard = () => {};

/** Eine Handbuch-Seite im selben Editor wie jede Notiz. */
export function HandbuchContent({ doc, learning }: { doc: object; learning: boolean }) {
  const navigate = useNavigate();
  const [content] = useState(() => JSON.stringify(doc));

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
      <NoteEditor content={content} onChange={discard} learning={learning} extensions={extensions} />
    </div>
  );
}
