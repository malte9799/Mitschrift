import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { useEditable } from '@/editor/useEditable';
import { BarButton, useBlockBar } from '@/editor/BlockBar';
import { InkWorkspace } from './editor/InkWorkspace';
import { pageDims, type InkPage } from './model';
import { useInk, type InkRef } from './ops';
import { pageToSvg, svgDataUri } from './render';
import { takeOpenOnMount } from './InkNode';

/** Vorschau einer Seite; Seiten behalten ihre Identität, solange sie sich nicht ändern. */
function PagePreview({ page }: { page: InkPage }) {
  const src = useMemo(() => svgDataUri(pageToSvg(page)), [page]);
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

  // Im Effect statt im useState-Initialisierer: StrictMode ruft den doppelt auf und verbraucht das Signal.
  useEffect(() => {
    if (editable && takeOpenOnMount()) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur beim Einfügen
  }, []);
  // Der Notiz-Editor darf den Fokus nicht behalten – sonst landen Tasten (Backspace!) dort und löschen den Block.
  useEffect(() => {
    if (!open) return;
    (editor.view.dom as HTMLElement).blur();
    // Auch Knöpfe im Block (Vorschau, Bearbeiten) liegen im Notiz-Editor: deren Fokus würde Esc dort enden lassen.
    const active = document.activeElement as HTMLElement | null;
    if (active && editor.view.dom.contains(active)) active.blur();
    // Danach die Arbeitsfläche fokussieren, damit Tastenkürzel (Esc, ⌘Z, Werkzeuge) sofort greifen.
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.ik-root.is-window')?.focus({ preventScroll: true }));
  }, [open, editor]);

  // Esc schließt das Fenster – außer die Arbeitsfläche hat es selbst gebraucht (Auswahl aufheben).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!doc || !doc.pages.length) return <NodeViewWrapper className="b-block b-ink" data-interactive="" />;
  const count = doc.pages.length;
  const i = Math.min(index, count - 1);
  const page = doc.pages[i];
  const go = (d: number) => setIndex((x) => Math.max(0, Math.min(count - 1, x + d)));
  const label = editable ? 'Handschrift bearbeiten' : 'Handschrift ansehen';

  return (
    <NodeViewWrapper className="b-block b-ink" data-interactive="">
      {bar.render(<BarButton icon={editable ? 'pencil' : 'expand'} label={label} text={editable ? 'Bearbeiten' : 'Öffnen'} onClick={() => setOpen(true)} />)}
      <div contentEditable={false}>
        <div className="b-block-head">
          <span className="b-block-badge">
            <Icon name="pencil" /> Handschrift
          </span>
          <span className="ib-side">
            <span className="ib-count">{count === 1 ? '1 Seite' : `${count} Seiten`}</span>
            <button type="button" className="b-chip-btn" onClick={() => setOpen(true)}>
              <Icon name={editable ? 'pencil' : 'expand'} /> {editable ? 'Bearbeiten' : 'Öffnen'}
            </button>
          </span>
        </div>

        <div className="ib-stage">
          <button type="button" className="ib-page" onClick={() => setOpen(true)} aria-label={label}>
            <PagePreview page={page} />
          </button>
        </div>

        {count > 1 && (
          <div className="ib-nav">
            <button type="button" className="ib-arrow" onClick={() => go(-1)} disabled={i === 0} aria-label="Vorherige Seite">
              <Icon name="chevron" className="ib-prev" />
            </button>
            <span className="ib-pos">
              Seite {i + 1} von {count}
            </span>
            <button type="button" className="ib-arrow" onClick={() => go(1)} disabled={i >= count - 1} aria-label="Nächste Seite">
              <Icon name="chevron" className="ib-next" />
            </button>
          </div>
        )}
      </div>

      {open &&
        createPortal(
          <div className="b-ink-window" data-own-keys="">
            <InkWorkspace ink={ref} title="Handschrift" readOnly={!editable} onClose={() => setOpen(false)} />
          </div>,
          document.body,
        )}
    </NodeViewWrapper>
  );
}
