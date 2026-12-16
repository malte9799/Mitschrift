import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { storage, type Note } from '@/storage';
import { noteHref } from '@/app/noteLinks';
import { Icon, type IconName } from '@/ui/Icon';
import { formatShortcut } from '@/ui/shortcut';

/** Die Aufklapp-Felder der Text-Toolbar: Notiz verlinken, Mehr. */

const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** Verlinkt die Markierung mit einer Notiz (Gegenstück zu „[[“ beim Schreiben). */
export function NoteLinkPanel({ editor, done }: { editor: Editor; done: () => void }) {
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => {
    void storage.listNotes().then((all) => setNotes(all.filter((n) => n.id !== editor.storage.noteLink.currentId)));
  }, [editor]);
  const q = query.trim().toLowerCase();
  const hits = notes.filter((n) => (n.title || 'Ohne Titel').toLowerCase().includes(q)).slice(0, 6);
  const link = (note: Note) => {
    editor.chain().focus().setMark('link', { href: noteHref(note.id) }).run();
    done();
  };
  return (
    <form
      className="c-toolbar-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (hits[0]) link(hits[0]);
      }}
    >
      <input
        autoFocus
        value={query}
        placeholder="Notiz verlinken …"
        aria-label="Notiz suchen"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          done();
          editor.commands.focus();
        }}
      />
      {hits.map((n) => (
        <button key={n.id} type="button" onClick={() => link(n)}>
          <Icon name="file" />
          <span>{n.title || 'Ohne Titel'}</span>
        </button>
      ))}
      {!hits.length && <p>Keine Notiz gefunden.</p>}
    </form>
  );
}

export function MorePanel({ editor, onGlossary, done }: { editor: Editor; onGlossary: () => void; done: () => void }) {
  const item = (icon: IconName, label: string, run: () => void, active = false, shortcut?: string) => (
    <button
      type="button"
      className={active ? 'active' : ''}
      onMouseDown={keepFocus}
      onClick={() => {
        run();
        done();
      }}
    >
      <Icon name={icon} />
      <span>{label}</span>
      {shortcut && <kbd>{formatShortcut(shortcut)}</kbd>}
    </button>
  );
  const chain = () => editor.chain().focus();
  return (
    <div className="c-toolbar-panel">
      <div className="c-toolbar-row">
        <button type="button" className={editor.isActive('paragraph') ? 'active' : ''} onMouseDown={keepFocus} onClick={() => chain().setParagraph().run()}>
          Text
        </button>
        {([1, 2, 3] as const).map((level) => (
          <button key={level} type="button" className={editor.isActive('heading', { level }) ? 'active' : ''} onMouseDown={keepFocus} onClick={() => chain().toggleHeading({ level }).run()}>
            H{level}
          </button>
        ))}
      </div>
      {item('cloze', 'Als Lücke markieren', () => chain().toggleCloze().run(), editor.isActive('cloze'), '⇧⌘L')}
      {item('book', 'Ins Glossar', onGlossary, false, '⇧⌘G')}
      {item('kbd', 'Taste', () => chain().toggleKbd().run(), editor.isActive('kbd'))}
      {item('subscript', 'Tiefgestellt', () => chain().toggleSubscript().run(), editor.isActive('subscript'))}
      {item('superscript', 'Hochgestellt', () => chain().toggleSuperscript().run(), editor.isActive('superscript'))}
      {item('x', 'Formatierung entfernen', () => chain().unsetAllMarks().run())}
    </div>
  );
}
