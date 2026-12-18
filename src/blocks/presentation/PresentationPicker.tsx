import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Editor } from '@tiptap/core';
import { storage, type Note } from '@/storage';
import { isDeckNote } from '@/app/deckNote';
import { currentNoteId } from '@/blocks/collection/registry';
import { Popover } from '@/blocks/collection/Popover';
import { Icon } from '@/ui/Icon';

const dateFmt = new Intl.DateTimeFormat('de', { day: 'numeric', month: 'short', year: 'numeric' });

interface PickerProps {
  anchor: HTMLElement;
  notes: Pick<Note, 'id' | 'title' | 'updatedAt'>[];
  onNew: () => void;
  onPick: (note: Pick<Note, 'id' | 'title'>) => void;
  onClose: () => void;
}

/** Auswahl beim Einfügen: neue Präsentation anlegen oder eine vorhandene Präsentationsnotiz verknüpfen. */
function PresentationPicker({ anchor, notes, onNew, onPick, onClose }: PickerProps) {
  const [query, setQuery] = useState('');
  const [hot, setHot] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => (q ? notes.filter((n) => (n.title || 'ohne titel').toLowerCase().includes(q)) : notes), [notes, q]);
  // Eintrag 0 = „Neue Präsentation“, danach die Notizen.
  const total = filtered.length + 1;
  const hotIndex = Math.min(hot, total - 1);

  // Das Popover fokussiert erst nach dem Platzieren selbst; danach gehört der Fokus dem Suchfeld.
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    document.querySelector('.pp-pop .is-hot')?.scrollIntoView({ block: 'nearest' });
  }, [hotIndex]);

  const choose = (i: number) => (i === 0 ? onNew() : onPick(filtered[i - 1]));

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setHot((h) => (Math.min(h, total - 1) + (e.key === 'ArrowDown' ? 1 : -1) + total) % total);
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      choose(hotIndex);
    }
  }

  return (
    <Popover anchor={anchor} onClose={onClose} className="pp-pop" label="Präsentation einfügen">
      <div className="b-pop-list">
        <button type="button" className={`b-pop-item${hotIndex === 0 ? ' is-hot' : ''}`} onClick={() => choose(0)} onMouseMove={() => setHot(0)}>
          <Icon name="plus" className="b-pop-icon" />
          <span>Neue Präsentation</span>
        </button>
      </div>
      <hr className="b-pop-sep" />
      <input
        ref={inputRef}
        className="b-pop-input"
        value={query}
        placeholder="Vorhandene Präsentation suchen …"
        aria-label="Präsentation suchen"
        onChange={(e) => {
          setQuery(e.target.value);
          setHot(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="b-pop-list pp-list">
        {filtered.map((n, k) => (
          <button
            key={n.id}
            type="button"
            className={`b-pop-item${hotIndex === k + 1 ? ' is-hot' : ''}`}
            onClick={() => choose(k + 1)}
            onMouseMove={() => setHot(k + 1)}
          >
            <Icon name="present" className="b-pop-icon" />
            <span className="pp-title">{n.title || 'Ohne Titel'}</span>
            <span className="pp-date">{dateFmt.format(n.updatedAt)}</span>
          </button>
        ))}
        {filtered.length === 0 && <p className="b-pop-empty">Keine Treffer.</p>}
      </div>
    </Popover>
  );
}

/**
 * Einfügen von „Präsentation“: Gibt es schon Präsentationsnotizen, öffnet eine Auswahl an der Cursorposition
 * (neu anlegen oder verknüpfen), sonst wird gleich eine neue Präsentation eingefügt.
 */
export async function startPresentationPicker(editor: Editor): Promise<void> {
  const here = currentNoteId(editor);
  let notes: Note[] = [];
  try {
    notes = (await storage.listNotes()).filter((n) => n.id !== here && isDeckNote(n)).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    /* Liste nicht lesbar: einfach neu anlegen */
  }
  if (editor.isDestroyed) return;
  if (!notes.length) {
    editor.chain().focus().insertPresentation().run();
    return;
  }

  // Unsichtbarer Anker an der Cursorposition – das Popover öffnet darunter (oder darüber).
  let rect = { left: 24, top: 120, height: 20 };
  try {
    const c = editor.view.coordsAtPos(editor.state.selection.from);
    rect = { left: c.left, top: c.top, height: Math.max(c.bottom - c.top, 4) };
  } catch {
    /* Editor nicht im Dokument: Standardposition */
  }
  const anchor = document.createElement('div');
  anchor.setAttribute('aria-hidden', 'true');
  Object.assign(anchor.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: '1px', height: `${rect.height}px`, pointerEvents: 'none' });
  document.body.appendChild(anchor);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);

  let done = false;
  const close = (then?: () => void) => {
    if (done) return;
    done = true;
    root.unmount();
    host.remove();
    anchor.remove();
    if (editor.isDestroyed) return;
    if (then) then();
    else editor.commands.focus();
  };

  root.render(
    <PresentationPicker
      anchor={anchor}
      notes={notes}
      onClose={() => close()}
      onNew={() => close(() => void editor.chain().focus().insertPresentation().run())}
      onPick={(n) => close(() => void editor.chain().focus().insertPresentationLink({ noteId: n.id, title: n.title }).run())}
    />,
  );
}
