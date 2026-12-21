import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { InkWorkspace } from './editor/InkWorkspace';
import { pageDims, type InkPage } from './model';
import { useInk, type InkRef } from './ops';
import { usePageSrc } from './editor/previewSrc';
import { PagerCard } from '@/blocks/workspace/PagerCard';
import { useBlockWindow } from '@/blocks/workspace/useBlockWindow';
import { InkPresentation } from './InkPresentation';
import { takeOpenOnMount } from './InkNode';

/** Vorschau einer Seite; Seiten behalten ihre Identität, solange sie sich nicht ändern. */
function PagePreview({ page }: { page: InkPage }) {
  const src = usePageSrc(page, 1200);
  const { w, h } = pageDims(page);
  return <img className="ib-img" src={src} width={w} height={h} alt="" draggable={false} />;
}

/** Eingebettete Handschrift im Text: Karte mit Vorschau der aktuellen Seite; Bearbeiten im Vollbild. */
export function InkView({ editor, getPos }: NodeViewProps) {
  const editable = useEditable(editor);
  const bar = useBlockBar(editor, getPos);
  const ref = useMemo<InkRef>(() => ({ editor, getPos }), [editor, getPos]);
  const doc = useInk(ref);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [play, setPlay] = useState<number | null>(null);

  // Im Effect statt im useState-Initialisierer: StrictMode ruft den doppelt auf und verbraucht das Signal.
  useEffect(() => {
    if (editable && takeOpenOnMount()) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur beim Einfügen
  }, []);
  useBlockWindow(editor, open, () => setOpen(false), play !== null);

  if (!doc || !doc.pages.length) return <NodeViewWrapper className="b-block b-ink" data-interactive="" />;
  const count = doc.pages.length;
  const i = Math.min(index, count - 1);
  const page = doc.pages[i];
  const label = editable ? 'Handschrift bearbeiten' : 'Handschrift ansehen';

  return (
    <NodeViewWrapper className="b-block b-ink" data-interactive="">
      {bar.render(
        <>
          <BarButton icon={editable ? 'pencil' : 'expand'} label={label} text={editable ? 'Bearbeiten' : 'Öffnen'} onClick={() => setOpen(true)} />
          <BarButton icon="present" label="Präsentieren" text="Präsentieren" onClick={() => setPlay(i)} />
        </>,
      )}
      <div contentEditable={false}>
        <PagerCard
          icon="pencil"
          badge="Handschrift"
          noun={['Seite', 'Seiten']}
          count={count}
          index={i}
          onIndex={setIndex}
          actions={
            <>
              <button type="button" className="b-chip-btn" onClick={() => setOpen(true)}>
                <Icon name={editable ? 'pencil' : 'expand'} /> {editable ? 'Bearbeiten' : 'Öffnen'}
              </button>
              <button type="button" className="b-chip-btn" onClick={() => setPlay(i)}>
                <Icon name="present" /> Präsentieren
              </button>
            </>
          }
        >
          <div className="ib-stage">
            <button type="button" className="ib-page" onClick={() => setOpen(true)} aria-label={label}>
              <PagePreview page={page} />
            </button>
          </div>
        </PagerCard>
      </div>

      {open &&
        createPortal(
          <div className="ws-window" data-own-keys="">
            <InkWorkspace ink={ref} title="Handschrift" readOnly={!editable} onActivePage={setIndex} onPresent={setPlay} onClose={() => setOpen(false)} />
          </div>,
          document.body,
        )}
      {play !== null && <InkPresentation ink={doc} startAt={play} onPageChange={setIndex} onClose={() => setPlay(null)} />}
    </NodeViewWrapper>
  );
}
