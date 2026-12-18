/** Textbearbeitung direkt auf der Folie: kleiner TipTap-Editor genau über dem Element. */
import { useEffect, useRef } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { defaultTextStyle, resolveColor, type RichDoc, type ShapeElement, type TextElement, type Theme } from '../model';
import { FitText, elementBoxStyle } from '../render/SlideView';
import { useEditorTick } from './ui';

const VALIGN = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const;

export const textExtensions = [
  StarterKit.configure({ codeBlock: false, horizontalRule: false, blockquote: false, heading: { levels: [1, 2, 3] }, link: false, dropcursor: false, gapcursor: false, trailingNode: false }),
  TextStyle,
  Color,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
];

export function TextEditor({ el, theme, initialChar, onEditor, onCommit }: { el: TextElement | ShapeElement; theme: Theme; initialChar?: string; onEditor: (e: Editor | null) => void; onCommit: (doc: RichDoc) => void }) {
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const done = useRef(false);
  const finish = (editor: Editor) => {
    if (done.current) return;
    done.current = true;
    commitRef.current(editor.getJSON() as RichDoc);
  };
  const editor = useEditor({
    extensions: textExtensions,
    content: el.doc && (el.doc.content?.length ?? 0) > 0 ? (el.doc as never) : '',
    autofocus: 'end',
    editorProps: {
      attributes: { class: 'pe-pm', spellcheck: 'true', 'aria-label': 'Text bearbeiten' },
      handleKeyDown: (_v, e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (editorRef.current) finish(editorRef.current);
          return true;
        }
        return false;
      },
    },
    onCreate: ({ editor: ed }) => {
      if (initialChar) ed.commands.insertContent(initialChar);
    },
    onBlur: ({ editor: ed, event }) => {
      const to = (event as FocusEvent).relatedTarget as Element | null;
      // Fokus wandert in Leiste/Informationen/Menü: Bearbeitung bleibt offen.
      if (to?.closest?.('.pe-inspector, .pe-toolbar, .b-pop')) return;
      finish(ed);
    },
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;
  useEffect(() => {
    onEditor(editor);
    return () => onEditor(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);
  useEditorTick(editor);

  const style = el.style ?? defaultTextStyle('body', { align: 'center', valign: 'middle' });
  const isShape = el.type === 'shape';
  return (
    <div className="ps-el pe-editing" style={elementBoxStyle(el)}>
      <div className={`ps-text-frame${isShape ? ' ps-shape-text' : ''}`} style={{ justifyContent: VALIGN[style.valign], background: el.type === 'text' && el.fill ? resolveColor(el.fill, theme) : undefined }}>
        <FitText style={style} theme={theme} fit={style.autoFit} h={el.h} deps={editor?.state.doc}>
          <EditorContent editor={editor} />
        </FitText>
      </div>
    </div>
  );
}
