import { sanitizeHref } from '@/lib/url';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import TextAlign from '@tiptap/extension-text-align';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { TaskList } from '@tiptap/extension-list';
import { TaskDueItem } from './TaskDueItem';
import { TextVariantExtension } from './TextVariant';
import { CalloutNode } from './CalloutNode';
import { Divider } from './Divider';
import { StoredImage } from './StoredImage';
import { learnExtensions } from '@/blocks';
import { CodeBlock } from '@/blocks/code/CodeBlock';
import { MarkdownClipboard } from './MarkdownClipboard';
import { ConfirmDelete } from './ConfirmDelete';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { MathBlock, MathInline } from './math/MathNodes';
import { Footnote, Kbd } from './Footnote';
import { NoteBlockNode } from './noteBlock/NoteBlockNode';
import { SmartLinkNode } from './smartLink/SmartLinkNode';
import { GlossaryHighlight } from '@/glossary/GlossaryHighlight';
import { FocusMode } from './FocusMode';
import { CommentMark } from './sideNotes/CommentMark';
import { Column, Columns } from './columns/Columns';
import { AiAnswer } from './AiAnswer';
import { Caret } from './Caret';
import { HighlightMark, TextColors } from './highlight';
import { isTauri } from '@/platform';

/** `collab`: Undo/Redo übernimmt die Collaboration-Erweiterung (Yjs), StarterKit darf keine eigene mitbringen. */
function buildExtensions(collab: boolean) {
  return [
  ...(isTauri ? [AiAnswer] : []),
  StarterKit.configure({
    ...(collab ? { undoRedo: false as const } : {}),
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false,
      // Zusätzlich zur Tiptap-Prüfung: nur Links, die sanitizeHref erlaubt (auch beim Einfügen/Laden).
      isAllowedUri: (url, { defaultValidate }) => sanitizeHref(url) !== null && defaultValidate(url),
    },
    // Ersetzt durch den Codeblock mit Highlighting, Zeilennummern und Kopier-Knopf.
    codeBlock: false,
    // Ersetzt durch die Trennlinie mit Stilen.
    horizontalRule: false,
  }),
  Divider,
  CodeBlock,
  TaskList,
  TaskDueItem.configure({ nested: true }),
  TextStyle,
  Color,
  HighlightMark,
  TextColors,
  Caret,
  TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['left', 'center', 'right', 'justify'] }),
  TextVariantExtension,
  StoredImage,
  CalloutNode,
  Subscript,
  Superscript,
  Kbd,
  MathInline,
  MathBlock,
  Footnote,
  NoteBlockNode,
  SmartLinkNode,
  CommentMark,
  Columns,
  Column,
  MarkdownClipboard,
  GlossaryHighlight,
  FocusMode,
  ConfirmDelete,
  ...learnExtensions,
  Placeholder.configure({
    placeholder: ({ node }) =>
      node.type.name === 'codeBlock' ? '' : node.type.name === 'heading' ? 'Überschrift' : 'Schreib etwas, oder tippe „/“ für Blöcke …',
    includeChildren: false,
  }),
];
}

export const noteExtensions = buildExtensions(false);
/** Für Notizen, die über den Sync mit Yjs bearbeitet werden. */
export const collabNoteExtensions = buildExtensions(true);
