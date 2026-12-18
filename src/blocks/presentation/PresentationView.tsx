import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';

/** Eingebettete Präsentation im Text (Platzhalter – wird vom Integrations-Agenten ersetzt). */
export function PresentationView(_props: NodeViewProps) {
  return (
    <NodeViewWrapper className="b-block b-presentation" data-interactive="">
      <div contentEditable={false}>Präsentation</div>
    </NodeViewWrapper>
  );
}
