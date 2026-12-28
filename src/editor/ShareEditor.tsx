import { useEffect, useMemo } from 'react';
import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from '@tiptap/react';
import type { AnyExtension } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { Icon } from '@/ui/Icon';
import { TableControls } from '@/blocks/table/TableControls';
import { collabNoteExtensions } from './extensions';

/**
 * Schlanker Editor für Link-Freigaben: derselbe Inhalt und dieselben Blöcke wie in Notizen (gleiches Schema, gleiches Y.Doc-Feld),
 * aber ohne alles, was auf die Notizen oder Dateien des Besuchers zugreift (Notiz-Links, Schnipsel, Glossar-Dialoge, Dateien).
 * Bilder und Dateien werden noch nicht mitgeteilt: Sie erscheinen als Platzhalter (nur Bilder von https-Adressen als Bild).
 */

function SharedBlock({ node }: { node: { type: { name: string }; attrs: Record<string, unknown> } }) {
  const isImage = node.type.name === 'image';
  const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
  return (
    <NodeViewWrapper className="share-ph-wrap" contentEditable={false}>
      {isImage && /^https:\/\//i.test(src) ? (
        <img src={src} alt={typeof node.attrs.alt === 'string' ? node.attrs.alt : ''} referrerPolicy="no-referrer" loading="lazy" className="share-img" />
      ) : (
        <div className="share-ph">
          <Icon name={isImage ? 'image' : 'file'} />
          <span>{isImage ? 'Bild nicht geteilt' : 'Datei nicht geteilt'}</span>
        </div>
      )}
    </NodeViewWrapper>
  );
}

const PLACEHOLDER_NODES = new Set(['image', 'attachment']);

/** Erweiterungen wie in Notizen, nur Bild und Datei durch Platzhalter ersetzt (ohne Einfügen/Ablegen lokaler Dateien). */
const shareExtensions: AnyExtension[] = collabNoteExtensions.map((ext) =>
  PLACEHOLDER_NODES.has((ext as AnyExtension).name)
    ? (ext as AnyExtension).extend({
        addNodeView() {
          return ReactNodeViewRenderer(SharedBlock);
        },
        addProseMirrorPlugins() {
          return [];
        },
        // Auch in jeder DOM-Ausgabe (Kopieren, Vorschau) nie `<img src="file:…">` – das würde lokal nach einer Datei suchen.
        renderHTML({ node }: { node: { type: { name: string }; attrs: Record<string, unknown> } }) {
          const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
          if (node.type.name === 'image' && /^https:\/\//i.test(src)) return ['img', { src, referrerpolicy: 'no-referrer' }];
          return ['div', { class: 'share-ph' }, node.type.name === 'image' ? 'Bild nicht geteilt' : 'Datei nicht geteilt'];
        },
      })
    : (ext as AnyExtension),
);

export interface ShareEditorProps {
  doc: Y.Doc;
  awareness: Awareness;
  editable: boolean;
  guest: { name: string; color: string };
}

export function ShareEditor({ doc, awareness, editable, guest }: ShareEditorProps) {
  const extensions = useMemo(
    () => [...shareExtensions, Collaboration.configure({ document: doc, field: 'default' }), CollaborationCaret.configure({ provider: { awareness }, user: guest })],
    // Name ändert sich später per `updateUser`, die Erweiterungen bleiben je Dokument gleich.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, awareness],
  );
  const editor = useEditor({ immediatelyRender: true, editable, extensions, editorProps: { attributes: { spellcheck: 'true', 'aria-label': 'Geteilte Notiz' } } }, [extensions]);
  useEffect(() => {
    if (editor && editor.isEditable !== editable) editor.setEditable(editable);
  }, [editor, editable]);
  useEffect(() => {
    if (editor && editable) editor.commands.updateUser(guest);
  }, [editor, editable, guest]);
  if (!editor) return null;
  return (
    <div className={`c-editor share-editor${editable ? '' : ' is-readonly'}`}>
      <div className="c-editor-body">
        <EditorContent editor={editor} />
        {editable && <TableControls editor={editor} />}
      </div>
    </div>
  );
}
