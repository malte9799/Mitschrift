import { useEffect, useMemo, useRef, useState } from 'react';
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { useNotes } from '@/hooks/useNotes';
import { useTags } from '@/hooks/useTags';
import { useProperties } from '@/hooks/useProperties';
import { CollectionBody } from '../collection/CollectionBody';
import { sheetViews, type CollectionData, type Sheet, type View } from '../collection/model';
import { currentNoteId } from '../collection/registry';
import { applyNotesChange, buildNotesCollection } from './virtual';

/** Alle Notizen als Sammlung; Änderungen in den Zellen wandern in die Notizen zurück. */
export function NoteCollectionView(props: NodeViewProps) {
  const { node, editor, getPos, updateAttributes } = props;
  const notes = useNotes();
  const tags = useTags();
  const defs = useProperties();
  const live = useMemo(() => (notes && tags && defs ? buildNotesCollection(notes, tags, defs) : null), [notes, tags, defs]);

  // Änderungen erscheinen sofort (draft); sobald der Speicher aufgeholt hat, zählt wieder `live`.
  const [draft, setDraft] = useState<CollectionData | null>(null);
  const base = useRef<CollectionData | null>(null);
  const inflight = useRef(0);
  const chain = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (inflight.current === 0) {
      setDraft(null);
      base.current = live;
    }
  }, [live]);
  if (!base.current && live) base.current = live;

  if (!live || !tags) return <NodeViewWrapper className="b-block b-coll" contentEditable={false} />;
  const data = draft ?? live;
  const own = node.attrs.views as Record<string, View[]>;

  return (
    <CollectionBody
      editor={editor}
      getPos={getPos}
      nodeSize={node.nodeSize}
      data={data}
      save={(next) => {
        const prev = base.current ?? live;
        base.current = next;
        setDraft(next);
        inflight.current++;
        chain.current = chain.current
          .then(() => applyNotesChange(prev, next, tags))
          .catch((err) => console.error('Notizen-Datenbank: Änderung konnte nicht gespeichert werden', err))
          .finally(() => {
            inflight.current--;
          });
        return chain.current;
      }}
      all={[data]}
      viewsOf={(sheet: Sheet) => (own[sheet.id]?.length ? own[sheet.id] : sheetViews(sheet))}
      saveViews={(sheetId, views) => updateAttributes({ views: { ...own, [sheetId]: views } })}
      parentNoteId={currentNoteId(editor)}
    />
  );
}
