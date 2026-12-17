/** Nur im Handbuch: Themenkarten eines Abschnitts und Erklärbilder. Beide sind feste Blöcke ohne eigenen Text. */
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Cover, Figure, type FigureName } from './art';
import { handbuchHref } from './blocks';
import { handbuchPages } from './registry';
import { SECTIONS, type SectionId } from './sections';

function CardsView({ node }: NodeViewProps) {
  const id = node.attrs.section as SectionId;
  const pages = handbuchPages.filter((p) => p.section === id);
  return (
    <NodeViewWrapper className="hb-cards" data-tone={SECTIONS[id].tone} data-count={pages.length} contentEditable={false}>
      {pages.map((p) => (
        // Der Klick wird in HandbuchContent abgefangen und clientseitig geöffnet.
        <a key={p.key} className="hb-card" href={handbuchHref(p.key)} draggable={false}>
          <span className="hb-card-art">{p.art && <Cover name={p.art} />}</span>
          <span className="hb-card-title">{p.title}</span>
          <span className="hb-card-text">{p.blurb}</span>
        </a>
      ))}
    </NodeViewWrapper>
  );
}

function FigureView({ node }: NodeViewProps) {
  const caption = node.attrs.caption as string;
  return (
    <NodeViewWrapper className="hb-figure" contentEditable={false}>
      <figure>
        <div className="hb-figure-art">
          <Figure name={node.attrs.name as FigureName} />
        </div>
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
    </NodeViewWrapper>
  );
}

export const HandbuchCards = Node.create({
  name: 'hbCards',
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes: () => ({ section: { default: 'start' } }),
  parseHTML: () => [{ tag: 'div[data-hb-cards]' }],
  renderHTML: () => ['div', { 'data-hb-cards': '' }],
  // Links sollen klickbar bleiben, statt dass der Editor den Klick als Auswahl nimmt.
  addNodeView: () => ReactNodeViewRenderer(CardsView, { stopEvent: () => true }),
});

export const HandbuchFigure = Node.create({
  name: 'hbFigure',
  group: 'block',
  atom: true,
  selectable: false,
  addAttributes: () => ({ name: { default: 'anatomy' }, caption: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-hb-figure]' }],
  renderHTML: () => ['div', { 'data-hb-figure': '' }],
  addNodeView: () => ReactNodeViewRenderer(FigureView, { stopEvent: () => true }),
});
