import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { PresentationWorkspace } from './editor/PresentationWorkspace';
import { DeckPresentation } from './present/DeckPresentation';
import { SlideView } from './render/SlideView';
import { slideTitle, themeOf } from './model';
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

  // Breite der Vorschau folgen
  const stageRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth));
    return () => ro.disconnect();
  }, [deck === null]);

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
  const count = deck.slides.length;
  const i = Math.min(index, count - 1);
  const slide = deck.slides[i];
  const theme = themeOf(deck.theme);
  const ratio = deck.aspect === '4:3' ? '4 / 3' : '16 / 9';
  const go = (d: number) => setIndex((x) => Math.max(0, Math.min(count - 1, x + d)));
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
        <div className="b-block-head">
          <span className="b-block-badge">
            <Icon name="present" /> Präsentation
          </span>
          <span className="pb-side">
            <span className="pb-count">{count === 1 ? '1 Folie' : `${count} Folien`}</span>
            {editable && (
              <button type="button" className="b-chip-btn" onClick={() => setEditing(true)}>
                <Icon name="pencil" /> Bearbeiten
              </button>
            )}
            <button type="button" className="b-chip-btn" onClick={() => startPlay(i)}>
              <Icon name="present" /> Präsentieren
            </button>
          </span>
        </div>

        <div className="pb-stage" ref={stageRef} style={{ aspectRatio: ratio }}>
          <button
            type="button"
            className="pb-slide"
            onClick={() => (editable ? setEditing(true) : startPlay(i))}
            aria-label={editable ? 'Präsentation bearbeiten' : 'Präsentation ansehen'}
          >
            {width > 0 && <SlideView data={slide.data} theme={theme} aspect={deck.aspect} width={width} mode="thumb" />}
          </button>
        </div>

        <div className="pb-nav">
          <button type="button" className="pb-arrow" onClick={() => go(-1)} disabled={i === 0} aria-label="Vorherige Folie">
            <Icon name="chevron" className="pb-prev" />
          </button>
          <span className="pb-pos" title={slideTitle(slide.data) || undefined}>
            Folie {i + 1} von {count}
          </span>
          <button type="button" className="pb-arrow" onClick={() => go(1)} disabled={i >= count - 1} aria-label="Nächste Folie">
            <Icon name="chevron" className="pb-next" />
          </button>
        </div>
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
