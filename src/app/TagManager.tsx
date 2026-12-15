import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { Tag } from '@/storage';
import { Icon } from '@/ui/Icon';
import { confirmDialog } from '@/ui/Dialog';
import { isTopDialog, useFocusTrap } from '@/ui/useFocusTrap';
import { useNotes } from '@/hooks/useNotes';
import { createTag, deleteTag } from './actions';
import { TagEditor, nextColor } from './TagPicker';

interface TagManagerProps {
  tags: Tag[];
  onClose: () => void;
}

/** Dialog „Tags verwalten“: alle Tags auf einen Blick – anlegen, umbenennen, Farbe ändern, zusammenführen, löschen. */
export function TagManager({ tags, onClose }: TagManagerProps) {
  const notes = useNotes();
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of notes ?? []) for (const id of n.tags) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [notes]);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useFocusTrap(ref, true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc im Bearbeiten-Feld schließt nur den Editor (das erledigt TagEditor selbst).
      if (e.key === 'Escape' && isTopDialog(ref.current) && !(e.target instanceof Element && e.target.closest('.tag-editor'))) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const n = name.trim();
  const exists = tags.some((t) => t.name.trim().toLowerCase() === n.toLowerCase());

  async function create() {
    if (!n || exists) return;
    await createTag(n, nextColor(tags));
    setName('');
  }

  return (
    <motion.div className="dialog-backdrop" onMouseDown={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div ref={ref} className="dialog tag-manager" role="dialog" aria-modal="true" aria-label="Tags verwalten" onMouseDown={(e) => e.stopPropagation()}>
        <h2 className="tag-manager-title">Tags verwalten</h2>
        <form
          className="tag-manager-new"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input value={name} placeholder="Neuen Tag anlegen …" aria-label="Neuer Tag" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="b-btn" disabled={!n || exists}>
            Anlegen
          </button>
        </form>
        <ul className="tag-picker-list tag-manager-list" aria-label="Tags">
          {tags.map((t) =>
            editing === t.id ? (
              <TagEditor key={t.id} tag={t} tags={tags} onDone={() => setEditing(null)} />
            ) : (
              <li key={t.id} className="tag-picker-row" data-color={t.color}>
                <span className="tag-picker-option">
                  <span className="tag-dot" aria-hidden="true" />
                  <span className="tag-picker-name">{t.name}</span>
                  <span className="side-tag-count">{counts.get(t.id) ?? 0}</span>
                </span>
                <button type="button" className="tag-picker-edit" aria-label={`${t.name} bearbeiten`} onClick={() => setEditing(t.id)}>
                  <Icon name="pencil" />
                </button>
                <button
                  type="button"
                  className="tag-picker-edit"
                  aria-label={`${t.name} löschen`}
                  title="Tag löschen"
                  onClick={async () => {
                    if (!(await confirmDialog(`Tag „${t.name}“ löschen? Es wird aus allen Notizen, Begriffen und Terminen entfernt.`, { confirmLabel: 'Löschen', danger: true }))) return;
                    await deleteTag(t.id);
                  }}
                >
                  <Icon name="trash" />
                </button>
              </li>
            ),
          )}
          {tags.length === 0 && <li className="tag-picker-empty">Noch keine Tags.</li>}
        </ul>
        <div className="dialog-actions">
          <button type="button" className="b-btn" onClick={onClose}>
            Fertig
          </button>
        </div>
      </div>
    </motion.div>
  );
}
