import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { navigateTo, noteHref } from '@/app/noteLinks';
import { isDeckNote } from '@/app/noteKind';
import { useEditable } from '@/editor/useEditable';
import { BarButton, BarSep, useBlockBar } from '@/editor/BlockBar';
import { useBlockWindow } from '@/blocks/workspace/useBlockWindow';
import { DeckCard } from './DeckCard';
import { DeckPresentation } from './present/DeckPresentation';
import { deckFromContent } from './model';

/** Verknüpfte Präsentationsnotiz: dieselbe Karte wie eine eingebettete, die Folien kommen live aus der Notiz. */
export function PresentationLinkView({ node, editor, getPos }: NodeViewProps) {
  const notes = useNotes();
  const editable = useEditable(editor);
  const bar = useBlockBar(editor, getPos);
  const noteId = node.attrs.noteId as string;
  const [index, setIndex] = useState(0);
  const [play, setPlay] = useState<{ from: number; presenter: boolean } | null>(null);

  const note = notes?.find((n) => n.id === noteId) ?? null;
  const deck = useMemo(() => (note && isDeckNote(note) ? deckFromContent(note.content) : null), [note?.content]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = note ? note.title || 'Ohne Titel' : (node.attrs.title as string) || 'Präsentation';
  const loading = notes === null;
  const open = () => navigateTo(noteHref(noteId));

  // Titel im Knoten aktuell halten (für Export/Kopieren) – ohne Undo-Schritt.
  useEffect(() => {
    if (!note || !editable || note.title === node.attrs.title) return;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'title', note.title).setMeta('addToHistory', false));
  }, [note?.title, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  // Der Notiz-Editor darf beim Vorführen den Fokus nicht behalten.
  useBlockWindow(editor, false, () => undefined, !!play);

  if (loading) return <NodeViewWrapper className="b-block b-presentation" data-interactive="" />;

  if (!deck) {
    return (
      <NodeViewWrapper className={`b-block b-coll b-coll-empty${bar.active ? ' is-selected' : ''}`} contentEditable={false}>
        {bar.render(note ? <BarButton icon="arrowRight" label="Notiz öffnen" text="Öffnen" onClick={open} /> : null)}
        <p className="b-coll-empty-title">
          <Icon name="present" /> {note ? title : 'Präsentation nicht gefunden'}
        </p>
        <p>{note ? 'Diese Notiz ist keine Präsentation mehr.' : 'Die verknüpfte Präsentation gibt es nicht mehr.'}</p>
        {note && (
          <button type="button" className="b-field-btn" onClick={open}>
            Öffnen
          </button>
        )}
      </NodeViewWrapper>
    );
  }

  const i = Math.min(index, deck.slides.length - 1);
  const startPlay = (from: number, presenter = false) => setPlay({ from, presenter });

  return (
    <NodeViewWrapper className="b-block b-presentation b-presentation-link" data-interactive="">
      {bar.render(
        <>
          <BarButton icon="arrowRight" label="Präsentationsnotiz öffnen" text="Öffnen" onClick={open} />
          <BarSep />
          <BarButton icon="present" label="Präsentieren" text="Präsentieren" onClick={() => startPlay(i)} />
        </>,
      )}
      <div contentEditable={false}>
        <DeckCard
          deck={deck}
          index={i}
          onIndex={setIndex}
          onSlideClick={open}
          slideLabel="Präsentationsnotiz öffnen"
          headExtra={
            <a href={noteHref(noteId)} className="pb-link" onClick={(e) => e.button === 0 && (e.preventDefault(), open())} draggable={false}>
              {title}
            </a>
          }
          actions={
            <>
              <button type="button" className="b-chip-btn" onClick={() => startPlay(i)}>
                <Icon name="present" /> Präsentieren
              </button>
            </>
          }
        />
      </div>

      {play &&
        createPortal(
          <DeckPresentation deck={deck} startAt={play.from} presenter={play.presenter} onSlideChange={setIndex} onClose={() => setPlay(null)} />,
          document.body,
        )}
    </NodeViewWrapper>
  );
}
