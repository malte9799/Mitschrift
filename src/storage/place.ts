import type { Note } from './types';

/**
 * Wohin eine Unterseite rückt, wenn ihre Eltern-Notiz `parent` gelöscht wird: eine Ebene nach oben.
 * Landet sie dabei auf der obersten Ebene, übernimmt sie den Ordner der gelöschten Notiz und bleibt so an ihrem Ort.
 */
export function liftedPlace(parent: Note | undefined): Pick<Note, 'parentId' | 'folder'> {
  const parentId = parent?.parentId ?? null;
  return { parentId, folder: parentId ? null : (parent?.folder ?? null) };
}
