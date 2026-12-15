import { storage, type Note, type PropertyDef, type PropValue, type Tag } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { notifyTagsChanged } from '@/hooks/useTags';
import { notifyPropertiesChanged } from '@/hooks/useProperties';
import type { CellValue, CollectionData, Field, Row, Sheet } from '../collection/model';

/**
 * Alle Notizen als eine Sammlung: jede Notiz ist eine Zeile, die festen Felder (Titel, Tags, Erstellt, Geändert)
 * und die Eigenschaften sind die Spalten. So lassen sich die Ansichten der Sammlung (Tabelle, Board, Galerie, Liste,
 * Kalender, Filter, Sortierung, Gruppen, Formeln) unverändert für Notizen nutzen. Die Zeilen gehören den Notizen –
 * {@link applyNotesChange} schreibt Änderungen dorthin zurück.
 */
export const NOTES_COLLECTION_ID = 'notes';
export const NOTES_SHEET_ID = 'notes';

export const FIELD_TITLE = 'title';
export const FIELD_TAGS = 'tags';
export const FIELD_CREATED = 'created';
export const FIELD_UPDATED = 'updated';
const FIXED = new Set([FIELD_TITLE, FIELD_TAGS, FIELD_CREATED, FIELD_UPDATED]);

/** Datum „YYYY-MM-DD“ in lokaler Zeit. */
const day = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Eigenschaften, die in der Sammlung als Spalten erscheinen; Verknüpfungen ohne Ziel zeigen auf die Notizen selbst. */
function propertyFields(defs: PropertyDef[]): Field[] {
  return defs.map((d) => (d.type === 'relation' && !d.relation ? { ...d, relation: { collectionId: NOTES_COLLECTION_ID, sheetId: NOTES_SHEET_ID } } : d));
}

export function buildNotesCollection(notes: Note[], tags: Tag[], defs: PropertyDef[]): CollectionData {
  const fields: Field[] = [
    { id: FIELD_TITLE, name: 'Titel', type: 'text' },
    { id: FIELD_TAGS, name: 'Tags', type: 'multiselect', options: tags.map((t) => ({ id: t.id, label: t.name, color: t.color })) },
    { id: FIELD_CREATED, name: 'Erstellt', type: 'date' },
    { id: FIELD_UPDATED, name: 'Geändert', type: 'date' },
    ...propertyFields(defs),
  ];
  const rows: Row[] = notes.map((n) => {
    const cells: Record<string, CellValue> = {
      [FIELD_TITLE]: n.title,
      [FIELD_TAGS]: n.tags,
      [FIELD_CREATED]: day(n.createdAt),
      [FIELD_UPDATED]: day(n.updatedAt),
    };
    for (const d of defs) cells[d.id] = n.props?.[d.id] ?? null;
    return { id: n.id, cells, noteId: n.id };
  });
  const sheet: Sheet = { id: NOTES_SHEET_ID, name: 'Notizen', fields, rows, sort: { fieldId: FIELD_CREATED, dir: 'desc' } };
  return { id: NOTES_COLLECTION_ID, title: 'Notizen', sheets: [sheet] };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Schreibt die Änderung einer Sammlung (aus {@link buildNotesCollection}) zurück in Notizen, Tags und Eigenschaften. */
export async function applyNotesChange(prev: CollectionData, next: CollectionData, tags: Tag[]) {
  const ps = prev.sheets[0];
  const ns = next.sheets[0];
  if (!ps || !ns) return;

  // Neue Optionen im Feld „Tags“ werden zu echten Tags, umbenannte/umgefärbte Optionen ändern das Tag.
  const tagField = ns.fields.find((f) => f.id === FIELD_TAGS);
  const tagIds = new Map<string, string>();
  for (const o of tagField?.options ?? []) {
    const existing = tags.find((t) => t.id === o.id);
    if (!existing) {
      const created = await storage.createTag(o.label, o.color);
      tagIds.set(o.id, created.id);
    } else if (existing.name !== o.label || existing.color !== o.color) {
      await storage.updateTag(o.id, { name: o.label, color: o.color });
    }
  }
  if (tagField?.options?.length !== tags.length || tagIds.size) notifyTagsChanged();

  // Eigenschaften: Definitionen speichern, wenn sich Spalten geändert haben.
  const defs = ns.fields.filter((f) => !FIXED.has(f.id));
  const prevDefs = ps.fields.filter((f) => !FIXED.has(f.id));
  if (!same(defs, prevDefs)) {
    await storage.saveProperties(defs);
    notifyPropertiesChanged();
  }
  const defIds = new Set(defs.map((d) => d.id));

  const prevRows = new Map(ps.rows.map((r) => [r.id, r]));
  const nextIds = new Set(ns.rows.map((r) => r.id));

  for (const row of ns.rows) {
    const old = prevRows.get(row.id);
    const mappedTags = (value: CellValue) => (Array.isArray(value) ? value.map((id) => tagIds.get(id) ?? id) : []);
    const props: Record<string, PropValue> = {};
    for (const id of defIds) if (row.cells[id] !== undefined && row.cells[id] !== null) props[id] = row.cells[id];

    if (!old) {
      // Neue Zeile → neue Notiz.
      await storage.createNote({ title: typeof row.cells[FIELD_TITLE] === 'string' ? (row.cells[FIELD_TITLE] as string) : '', tags: mappedTags(row.cells[FIELD_TAGS]), props });
      continue;
    }
    const patch: { title?: string; tags?: string[]; props?: Record<string, PropValue> } = {};
    if (!same(row.cells[FIELD_TITLE], old.cells[FIELD_TITLE])) patch.title = typeof row.cells[FIELD_TITLE] === 'string' ? (row.cells[FIELD_TITLE] as string) : '';
    if (!same(row.cells[FIELD_TAGS], old.cells[FIELD_TAGS]) || tagIds.size) {
      const mapped = mappedTags(row.cells[FIELD_TAGS]);
      if (!same(mapped, old.cells[FIELD_TAGS])) patch.tags = mapped;
    }
    const changedProps = [...defIds].filter((id) => !same(row.cells[id], old.cells[id]));
    if (changedProps.length) {
      const note = await storage.getNote(row.id);
      if (!note) continue;
      patch.props = { ...(note.props ?? {}) };
      for (const id of changedProps) patch.props[id] = (row.cells[id] ?? null) as PropValue;
    }
    if (Object.keys(patch).length) await storage.updateNote(row.id, patch);
  }

  // Zeile entfernt → Notiz in den Papierkorb.
  for (const id of prevRows.keys()) if (!nextIds.has(id)) await storage.deleteNote(id);
  notifyNotesChanged();
}
