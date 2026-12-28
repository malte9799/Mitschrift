import { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { noteHref } from './noteLinks';
import { setTaskChecked, tasksOf } from './tasks';
import type { LayoutContext } from './AppLayout';

const formatDue = (date: string) => new Date(`${date}T00:00`).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
const today = () => new Date().toLocaleDateString('sv-SE');

/** Alle Aufgaben aus allen Dokumenten, nach Dokument gruppiert. */
export function TasksPage() {
  const { toggleSidebar } = useOutletContext<LayoutContext>();
  const notes = useNotes();
  const [showDone, setShowDone] = useState(false);
  /** Angeklickte Haken, die noch nicht gespeichert sind – sonst spränge das Kästchen bis dahin zurück. */
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const forget = (key: string) => setPending(({ [key]: _, ...rest }) => rest);
  useEffect(() => {
    setPending((cur) => {
      const open = Object.entries(cur).filter(([key, checked]) => {
        const [noteId, index] = key.split('/');
        const note = notes?.find((n) => n.id === noteId);
        return note && tasksOf(note).some((t) => t.index === Number(index) && t.checked !== checked);
      });
      return open.length === Object.keys(cur).length ? cur : Object.fromEntries(open);
    });
  }, [notes]);
  useEffect(() => {
    document.title = 'Aufgaben – Mitschrift';
  }, []);

  const groups = useMemo(
    () =>
      (notes ?? [])
        .filter((n) => !n.template)
        .map((note) => ({ note, tasks: tasksOf(note).filter((t) => showDone || !t.checked) }))
        .filter((g) => g.tasks.length),
    [notes, showDone],
  );

  return (
    <div className="tasks-screen">
      <header className="tasks-head">
        <button type="button" className="icon-btn mobile-only" onClick={toggleSidebar} aria-label="Seitenleiste einblenden">
          <Icon name="menu" />
        </button>
        <h1>Aufgaben</h1>
        <label className="tasks-done">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Erledigte zeigen
        </label>
      </header>
      {groups.map(({ note, tasks }) => (
        <section key={note.id} className="tasks-group">
          <h2>
            <Link to={noteHref(note.id)}>{note.title || 'Ohne Titel'}</Link>
          </h2>
          <ul>
            {tasks.map((t) => {
              const key = `${note.id}/${t.index}`;
              const checked = pending[key] ?? t.checked;
              return (
                <li key={t.index}>
                  <label className={checked ? 'is-done' : undefined}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setPending((cur) => ({ ...cur, [key]: e.target.checked }));
                        setTaskChecked(t, e.target.checked).then(
                          (written) => written || forget(key),
                          () => forget(key),
                        );
                      }}
                    />
                    <span>{t.text}</span>
                  </label>
                  {t.dueDate && (
                    <span className={`tasks-due${!checked && t.dueDate < today() ? ' is-late' : ''}`}>
                      {formatDue(t.dueDate)}
                      {t.dueTime && `, ${t.dueTime}`}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {notes && !groups.length && (
        <p className="tasks-empty">Keine offenen Aufgaben. Tippe in einem Dokument „[ ]“ und Leertaste, um eine anzulegen.</p>
      )}
    </div>
  );
}
