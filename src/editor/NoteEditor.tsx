import { useEditor, EditorContent } from '@tiptap/react';
import type { Schema } from '@tiptap/pm/model';
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import { noteExtensions, collabNoteExtensions } from './extensions';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import type { NoteCollab } from '@/sync/useNoteCollab';
import { useSession, type AccountUser } from '@/account';
import type { AnyExtension } from '@tiptap/core';
import { getPrefs } from '@/app/prefs';
import { SlashCommand } from './SlashCommand';
import { NoteLink } from './NoteLink';
import { NoteLinkHover } from './noteBlock/NoteLinkHover';
import { SmartLinkHover } from './smartLink/SmartLinkHover';
import { GlossaryHover } from '@/glossary/GlossaryHover';
import { Toolbar } from './Toolbar';
import { DragHandle } from './DragHandle';
import { EditorContextMenu } from './EditorContextMenu';
import { BlockSelection } from './BlockSelection';
import { useSnippets } from '@/hooks/useSnippets';
import { BlockBar } from './BlockBar';
import { TableControls } from '@/blocks/table/TableControls';
import { SideNotes, getSideNotes, parseSideNotes, sideNotesKey } from './sideNotes/model';
import { SideNotesLayer } from './sideNotes/SideNotesLayer';
import { SideNotesSync } from './sideNotes/sync';
import { sideNoteMap, sideNotesOf } from '@/sync/sideNotes';
import { PageFrames } from './PageFrames';
import { InlineAtomEditor } from './InlineAtomEditor';
import { CodeWorkspaceHost } from '@/blocks/code/CodeWorkspace';

interface NoteEditorProps {
  /** ID der Notiz – für „[[“-Links (nicht auf sich selbst, Eltern neuer Unterseiten). */
  noteId?: string;
  content: string;
  onChange: (json: string) => void;
  /** Lernmodus: Editor ist schreibgeschützt, interaktive Blöcke werden zu Übungen. */
  learning: boolean;
  /** Meldet die Tiptap-Editor-Instanz nach oben, z. B. für die Bausteine-Seitenleiste. */
  onEditorReady?: Dispatch<SetStateAction<Editor | null>>;
  /** Sync aktiv: Inhalt und Cursor hängen am Y.Doc der Notiz (`content` dient dann nur noch den Randnotizen). */
  collab?: NoteCollab;
  /** Zusätzliche Block-Typen, z. B. die nur im Handbuch vorkommenden. Beim Mounten festgelegt. */
  extensions?: AnyExtension[];
  /**
   * Eigene Oberfläche statt Text-Editor (Präsentationsnotizen): Der Editor läuft unsichtbar weiter
   * (Speichern, Sync, Rückgängig), gezeigt wird nur, was `renderBody` liefert.
   */
  renderBody?: (editor: Editor) => ReactNode;
}

/**
 * Gespeicherten Inhalt lesen. Ist er kein gültiges JSON (z. B. von Hand bearbeitete Datei),
 * wird er als Text angezeigt statt die Notiz unbenutzbar zu machen – so geht nichts verloren.
 */
function parseContent(content: string) {
  if (!content) return null;
  try {
    const doc = JSON.parse(content);
    if (doc && typeof doc === 'object' && doc.type === 'doc') return doc;
  } catch {
    /* unten als Text */
  }
  return {
    type: 'doc',
    content: content.split(/\n/).map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
  };
}

interface JsonNode {
  type?: string;
  content?: JsonNode[];
  marks?: { type?: string }[];
}

/** Block- und Formatierungstypen im JSON, die das Schema nicht kennt. */
function unknownTypes(doc: JsonNode | null, schema: Schema): string[] {
  const found = new Set<string>();
  const walk = (n: JsonNode) => {
    if (n.type && !schema.nodes[n.type]) found.add(n.type);
    for (const m of n.marks ?? []) if (m.type && !schema.marks[m.type]) found.add(m.type);
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  return [...found];
}

/** Ruhezeit nach der letzten Änderung, bevor das Dokument serialisiert und gemeldet wird. */
const SERIALIZE_DELAY = 300;

/** Blockbasierter Rich-Text-Editor: Tiptap-Kern + Slash-Menü, Bubble-Toolbar, Drag-Handle. */
/** Farbe und Name des eigenen Cursors für andere (nur lokal ausgedacht, nicht verschlüsselt gespeichert). */
/** Name und Farbe am Cursor für die anderen: Konto-Name (sonst E-Mail vor dem @), Farbe fest je Konto. */
function cursorUser(clientId: number, user?: AccountUser | null) {
  const colors = ['#5B5BD6', '#E5484D', '#30A46C', '#F76B15', '#0091FF', '#AB4ABA', '#E93D82'];
  if (!user) return { name: `Gast ${clientId % 100}`, color: colors[clientId % colors.length] };
  let h = 0;
  for (const ch of user.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { name: user.name?.trim() || user.email.split('@')[0], color: colors[h % colors.length] };
}

export function NoteEditor({ noteId, content, onChange, learning, onEditorReady, collab, extensions = [], renderBody }: NoteEditorProps) {
  const { snippets } = useSnippets();
  const { user } = useSession();
  const snippetsRef = useRef(snippets);
  snippetsRef.current = snippets;
  const lastJson = useRef(content);
  // Randnotizen stehen im selben JSON wie der Text (Feld `sideNotes`), damit Anker und Inhalt zusammen gespeichert werden.
  const [initial] = useState(() => parseContent(content));
  /**
   * Gespeicherter Inhalt enthält Blöcke, die dieser Editor nicht kennt (z. B. aus einer neueren
   * Version oder von Hand bearbeitet). Dann nur lesen und nie speichern – sonst würden die
   * unbekannten Teile beim ersten Tastendruck überschrieben.
   */
  const contentError = useRef(false);
  const [locked, setLocked] = useState(false);
  // Serialisierung (getJSON + stringify über das ganze Dokument) ist teuer: pro Transaktion nur „dirty“ merken,
  // erst nach kurzer Ruhe, beim Verlassen oder wenn der Tab verborgen wird tatsächlich bauen.
  const dirty = useRef(false);
  const serializeTimer = useRef<ReturnType<typeof setTimeout>>();
  const editorRef = useRef<Editor | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  /** Gibt eine ausstehende Änderung sofort per `onChange` ab. Gesperrte Notizen speichern nie. */
  const flushChange = useRef(() => {
    clearTimeout(serializeTimer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || contentError.current) return;
    const sideNotes = getSideNotes(ed.state);
    const json = JSON.stringify(sideNotes.length ? { ...ed.getJSON(), sideNotes } : ed.getJSON());
    if (json === lastJson.current) return;
    lastJson.current = json;
    onChangeRef.current(json);
  }).current;

  const editor = useEditor({
    immediatelyRender: true,
    editable: !learning,
    extensions: [
      ...(collab
        ? [
            ...collabNoteExtensions,
            Collaboration.configure({ document: collab.doc, field: 'default' }),
            CollaborationCaret.configure({ provider: { awareness: collab.awareness }, user: cursorUser(collab.doc.clientID, user) }),
          ]
        : noteExtensions),
      SideNotes.configure({
        initial: parseSideNotes(initial?.sideNotes),
        isDeleted: collab ? (id) => sideNoteMap(collab.doc).get(id) === null : null,
      }),
      SideNotesSync.configure({ doc: collab?.doc ?? null, initial: sideNotesOf(initial) }),
      SlashCommand.configure({}),
      NoteLink,
      ...extensions,
    ],
    // Mit Sync kommt der Inhalt aus dem Y.Doc.
    ...(collab ? {} : { content: initial ?? '' }),
    enableContentCheck: true,
    editorProps: { attributes: () => ({ spellcheck: String(getPrefs().spellcheck) }) },
    onContentError: ({ editor, error }) => {
      // Nur der gespeicherte Startinhalt zählt; spätere ungültige Einfügungen lehnt Tiptap selbst ab.
      if (editor.isInitialized) return;
      // Kleinigkeiten (z. B. leere Textknoten) repariert Tiptap verlustfrei. Sperren nur, wenn Block-
      // oder Formatierungstypen fehlen – die gingen beim nächsten Speichern verloren.
      const unknown = unknownTypes(initial, editor.schema);
      if (!unknown.length) return;
      console.error(`Mitschrift: Notiz enthält unbekannte Typen (${unknown.join(', ')})`, error);
      contentError.current = true;
      queueMicrotask(() => setLocked(true));
    },
    // Über create/destroy melden statt per Effect: StrictMode erzeugt die Instanz
    // doppelt, ein Effect konnte sonst die bereits zerstörte Instanz nach oben geben.
    onCreate: ({ editor }) => {
      editorRef.current = editor;
      onEditorReady?.(editor);
      editor.on('destroy', () => onEditorReady?.((cur) => (cur === editor ? null : cur)));
    },
    // Statt onUpdate: Auch reine Randnotiz-Änderungen (ohne Text-Änderung) sollen speichern.
    onTransaction: ({ editor, transaction }) => {
      if (contentError.current) return;
      if ((!transaction.docChanged && !transaction.getMeta(sideNotesKey)) || transaction.getMeta('preventUpdate')) return;
      editorRef.current = editor;
      // Mit Sync spiegelt der Editor beim Öffnen und bei fremden Änderungen nur das Y.Doc. Das ist keine Bearbeitung hier
      // (sonst bekäme die Notiz beim bloßen Öffnen einen neuen Zeitstempel); fremde Inhalte schreibt der Sync selbst.
      const y = transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
      if (y?.isChangeOrigin && !y.isUndoRedoOperation) return;
      dirty.current = true;
      clearTimeout(serializeTimer.current);
      serializeTimer.current = setTimeout(flushChange, SERIALIZE_DELAY);
    },
  });

  // Nichts verlieren: Beim Unmount (Layout-Cleanup läuft vor dem Flush von useNote) sowie bei verborgenem Tab
  // oder Schließen die ausstehende Änderung sofort abgeben. Capture, damit wir vor den Listenern von useNote dran sind.
  useLayoutEffect(() => {
    const onVisibility = () => document.visibilityState === 'hidden' && flushChange();
    document.addEventListener('visibilitychange', onVisibility, true);
    window.addEventListener('pagehide', flushChange, true);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility, true);
      window.removeEventListener('pagehide', flushChange, true);
      flushChange();
    };
  }, [flushChange]);

  useEffect(() => {
    if (!editor) return;
    editor.storage.slashCommand.getSnippets = () => snippetsRef.current;
  }, [editor, snippets]);

  useEffect(() => {
    if (editor) editor.storage.noteLink.currentId = noteId ?? null;
  }, [editor, noteId]);

  // Die Sitzung lädt evtl. erst nach dem Editor: Name am Cursor dann nachziehen.
  const userKey = user ? `${user.id}|${user.name}|${user.email}` : '';
  useEffect(() => {
    if (editor && collab && user) editor.commands.updateUser(cursorUser(collab.doc.clientID, user));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, collab, userKey]);

  useEffect(() => {
    const editable = !learning && !locked;
    if (!editor || editor.isEditable === editable) return;
    editor.setEditable(editable);
  }, [editor, learning, locked]);

  if (!editor) return null;

  if (renderBody)
    return (
      <div className="c-editor is-custom">
        {locked && (
          <p className="c-editor-locked" role="alert">
            Diese Notiz enthält Inhalte, die Mitschrift nicht darstellen kann. Bearbeiten ist gesperrt, damit nichts überschrieben wird.
          </p>
        )}
        <div hidden>
          <EditorContent editor={editor} />
        </div>
        {renderBody(editor)}
      </div>
    );

  return (
    <div className={`c-editor${learning ? ' is-learning' : ''}`}>
      {locked && (
        <p className="c-editor-locked" role="alert">
          Diese Notiz enthält Inhalte, die Mitschrift nicht darstellen kann. Bearbeiten ist gesperrt, damit nichts überschrieben wird.
        </p>
      )}
      {!learning && !locked && <Toolbar editor={editor} />}
      <div className="c-editor-body">
        {!learning && <DragHandle editor={editor} />}
        <PageFrames editor={editor} />
        <EditorContent editor={editor} />
        <SideNotesLayer editor={editor} />
        <NoteLinkHover editor={editor} />
        <SmartLinkHover editor={editor} />
        <GlossaryHover editor={editor} />
        <EditorContextMenu editor={editor} learning={learning} />
        {!learning && <BlockSelection editor={editor} />}
        {!learning && <BlockBar editor={editor} />}
        {!learning && <TableControls editor={editor} />}
        {!learning && <InlineAtomEditor editor={editor} />}
      </div>
      <CodeWorkspaceHost editor={editor} />
    </div>
  );
}
