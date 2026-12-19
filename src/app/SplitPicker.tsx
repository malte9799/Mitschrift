import { useMemo, useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { Icon } from '@/ui/Icon';
import { useNotes } from '@/hooks/useNotes';
import { noteIcon } from './noteKind';
import { setSplit } from './tabs';

/** Auswahl der Notiz für die geteilte Ansicht (rechts neben der aktuellen). */
export function SplitPicker({ anchor, currentId, onClose }: { anchor: HTMLElement; currentId: string; onClose: () => void }) {
  const notes = useNotes();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const s = q.trim().toLocaleLowerCase('de');
    return [...(notes ?? [])]
      .filter((n) => n.id !== currentId && (!s || (n.title || 'Ohne Titel').toLocaleLowerCase('de').includes(s)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 12);
  }, [notes, q, currentId]);
  return (
    <Popover anchor={anchor} onClose={onClose} align="end" className="split-pop" label="Notiz rechts öffnen">
      <div className="b-pop-list">
        <p className="b-pop-label">Rechts daneben öffnen</p>
        <input className="split-search" autoFocus value={q} placeholder="Notiz suchen …" onChange={(e) => setQ(e.target.value)} />
        {list.map((n) => (
          <button
            key={n.id}
            type="button"
            className="b-pop-item"
            onClick={() => {
              setSplit(n.id);
              onClose();
            }}
          >
            <Icon name={noteIcon(n)} className="b-pop-icon" />
            {n.title || 'Ohne Titel'}
          </button>
        ))}
        {list.length === 0 && <p className="b-empty">Nichts gefunden.</p>}
      </div>
    </Popover>
  );
}
