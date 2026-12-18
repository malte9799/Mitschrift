import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { PresentationWorkspace } from './editor/PresentationWorkspace';
import { DeckPresentation } from './present/DeckPresentation';
import { DeckCard } from './DeckCard';
import { readDeck, useDeck, type DeckRef } from './ops';
import { takeOpenOnMount } from './PresentationNode';

/** Eingebettete Präsentation im Text: Karte mit der aktuellen Folie; Bearbeiten und Präsentieren im Vollbild. */
export function PresentationView({ editor, getPos }: NodeViewProps) {
  const editable = useEditable(editor);
  const bar = useBlockBar(editor, getPos);
  const ref = useMemo<DeckRef>(() => ({ editor, getPos }), [editor, getPos]);
  const deck = useDeck(ref);
  const [editing, setEditing] = useState(false);
  const [play, setPlay] = useState<{ from: number; presenter: boolean } | null>(null);
  const [index, setIndex] = useState(0);

  // Im Effect statt im useState-Initialisierer: StrictMode ruft den doppelt auf und verbraucht das Signal.
  useEffect(() => {
    if (editable && takeOpenOnMount()) setEditing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur beim Einfügen
  }, []);
  // Der Notiz-Editor darf den Fokus nicht behalten – sonst landen Tasten (Backspace!) dort und löschen den Block.
  useEffect(() => {
    if (editing || play) (editor.view.dom as HTMLElement).blur();
  }, [editing, play, editor]);

  // Esc schließt das Editor-Fenster (das Vorführen behandelt Esc selbst).
  useEffect(() => {
    if (!editing || play) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      setEditing(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, play]);

  if (!deck) return <NodeViewWrapper className="b-block b-presentation" data-interactive="" />;
  const i = Math.min(index, deck.slides.length - 1);
  const startPlay = (from: number, presenter = false) => setPlay({ from, presenter });

  return (
    <NodeViewWrapper className="b-block b-presentation" data-interactive="">
      {bar.render(
        <>
          {editable && <BarButton icon="pencil" label="Präsentation bearbeiten" text="Bearbeiten" onClick={() => setEditing(true)} />}
          <BarButton icon="present" label="Präsentieren" text="Präsentieren" onClick={() => startPlay(i)} />
        </>,
      )}
      <div contentEditable={false}>
        <DeckCard
          deck={deck}
          index={i}
          onIndex={setIndex}
          onSlideClick={() => (editable ? setEditing(true) : startPlay(i))}
          slideLabel={editable ? 'Präsentation bearbeiten' : 'Präsentation ansehen'}
          actions={
            <>
              {editable && (
                <button type="button" className="b-chip-btn" onClick={() => setEditing(true)}>
                  <Icon name="pencil" /> Bearbeiten
                </button>
              )}
              <button type="button" className="b-chip-btn" onClick={() => startPlay(i)}>
                <Icon name="present" /> Präsentieren
              </button>
            </>
          }
        />
      </div>

      {editing &&
        createPortal(
          <div className="b-presentation-window" data-own-keys="">
            <PresentationWorkspace
              deck={ref}
              title="Präsentation"
              readOnly={!editable}
              onClose={() => setEditing(false)}
              onPresent={(from, presenter) => startPlay(from, !!presenter)}
              onActiveSlide={setIndex}
            />
          </div>,
          document.body,
        )}

      {play &&
        (() => {
          const d = readDeck(ref);
          return d
            ? createPortal(
                <DeckPresentation
                  deck={d}
                  startAt={play.from}
                  presenter={play.presenter}
                  onSlideChange={(n) => setIndex(n)}
                  onClose={() => setPlay(null)}
                />,
                document.body,
              )
            : null;
        })()}
    </NodeViewWrapper>
  );
}
