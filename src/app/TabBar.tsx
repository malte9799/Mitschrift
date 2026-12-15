import { useNavigate } from 'react-router-dom';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { createNote } from './actions';
import { noteHref } from './noteLinks';
import { closeTab, openInNewTab, setSplit, useTabs } from './tabs';

/** Leiste mit den offenen Notizen. Erscheint erst ab zwei Tabs. */
export function TabBar({ currentId }: { currentId: string }) {
  const { tabs, active, split } = useTabs();
  const notes = useNotes();
  const navigate = useNavigate();
  if (tabs.length < 2) return null;
  const title = (id: string) => notes?.find((n) => n.id === id)?.title || 'Ohne Titel';

  async function addTab() {
    const note = await createNote();
    navigate(noteHref(openInNewTab(note.id, currentId)));
  }

  return (
    <div className="tab-bar" role="tablist" aria-label="Offene Notizen">
      {tabs.map((id) => (
        <div key={id} className={`tab${id === (active ?? currentId) ? ' is-active' : ''}`} role="presentation">
          <button
            type="button"
            role="tab"
            aria-selected={id === (active ?? currentId)}
            className="tab-title"
            title={title(id)}
            onClick={() => navigate(noteHref(id))}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                const next = closeTab(id);
                if (next && id === currentId) navigate(noteHref(next));
              }
            }}
          >
            {split === id && <Icon name="compare" className="tab-split" />}
            <span>{title(id)}</span>
          </button>
          <button
            type="button"
            className="tab-close"
            aria-label={`Tab „${title(id)}“ schließen`}
            onClick={() => {
              const next = closeTab(id);
              if (next && id === currentId) navigate(noteHref(next));
            }}
          >
            <Icon name="x" />
          </button>
        </div>
      ))}
      <button type="button" className="tab-add" aria-label="Neuer Tab mit neuer Notiz" title="Neue Notiz in neuem Tab" onClick={() => void addTab()}>
        <Icon name="plus" />
      </button>
      {split && (
        <button type="button" className="tab-add" aria-label="Geteilte Ansicht schließen" title="Geteilte Ansicht schließen" onClick={() => setSplit(null)}>
          <Icon name="compare" />
        </button>
      )}
    </div>
  );
}
