/**
 * Randnotizen und Kommentare im Sync. Im Speicher liegen sie neben dem Text im Notiz-JSON (Feld `sideNotes`), für den Sync und das
 * Teilen als Map `id → Notiz` im selben Y.Doc wie der Text – so laufen sie verschlüsselt mit, ohne Änderung am Server.
 *
 * - Je Randnotiz gewinnt die letzte Änderung; `null` ist die Löschmarke.
 * - Eine ID, die die Map nicht kennt, ist nicht gelöscht, nur noch nicht übertragen (ältere Stände): lokale Notizen bleiben dann stehen.
 * - Der Anker ist eine Yjs-Position auf den Block, `pos` gilt nur im jeweiligen Dokumentstand.
 */
import * as Y from 'yjs';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { parseSideNotes, type SideNote } from '@/editor/sideNotes/model';

export const SIDE_NOTES = 'sideNotes';
/** Feld des Textes im Y.Doc (siehe `engine.ts`). */
const TEXT = 'default';

type Stored = SideNote & { anchor?: unknown };

export const sideNoteMap = (doc: Y.Doc) => doc.getMap<Stored | null>(SIDE_NOTES);

/** Randnotizen aus dem Notiz-JSON. Ohne ID keine Übertragung (sie bekäme auf jedem Gerät eine andere). */
export function sideNotesOf(content: string | object | null | undefined): SideNote[] {
  try {
    const json = typeof content === 'string' ? (JSON.parse(content) as unknown) : content;
    const raw = (json as { sideNotes?: unknown } | null)?.sideNotes;
    return Array.isArray(raw) ? parseSideNotes(raw.filter((n) => typeof (n as { id?: unknown })?.id === 'string')) : [];
  } catch {
    return [];
  }
}

/** Nummer des obersten Blocks, in dem `pos` liegt. */
function blockIndex(doc: PMNode, pos: number): number {
  let end = 0;
  for (let i = 0; i < doc.childCount; i++) {
    end += doc.child(i).nodeSize;
    if (pos < end) return i;
  }
  return Math.max(0, doc.childCount - 1);
}

function blockPos(doc: PMNode, index: number): number {
  let pos = 0;
  for (let i = 0; i < Math.min(index, doc.childCount - 1); i++) pos += doc.child(i).nodeSize;
  return pos;
}

function anchorIndex(ydoc: Y.Doc, anchor: unknown): number | null {
  if (!anchor) return null;
  try {
    const abs = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(anchor), ydoc);
    return abs && abs.type === ydoc.getXmlFragment(TEXT) ? abs.index : null;
  } catch {
    return null;
  }
}

const withoutPos = ({ pos: _p, anchor: _a, ...rest }: Stored) => JSON.stringify(parseSideNotes([{ ...rest, pos: 0 }])[0]);

/** Schreibt eine Randnotiz in die Map, wenn sich Inhalt oder Block geändert haben. Gelöschte bleiben gelöscht. */
export function writeSideNote(ydoc: Y.Doc, doc: PMNode, note: SideNote) {
  const map = sideNoteMap(ydoc);
  const have = map.get(note.id);
  if (have === null) return;
  const text = ydoc.getXmlFragment(TEXT);
  const index = blockIndex(doc, note.pos);
  if (have && withoutPos(have) === withoutPos(note) && anchorIndex(ydoc, have.anchor) === index) return;
  const anchor = text.length ? (Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, Math.min(index, text.length - 1))) as unknown) : null;
  map.set(note.id, { ...note, anchor });
}

/**
 * `onlyMissing`: nur unbekannte ergänzen. Löscht nie – Löschen ist eine Bearbeitung im Editor, ein veralteter Stand ohne die
 * Notiz (Datei, anderes Gerät) darf sie nicht entfernen.
 */
export function putSideNotes(ydoc: Y.Doc, doc: PMNode, notes: SideNote[], onlyMissing = false) {
  const map = sideNoteMap(ydoc);
  ydoc.transact(() => {
    // Feste Reihenfolge: Beim Seeding müssen zwei Geräte bytegleiche Einträge erzeugen.
    for (const n of [...notes].sort((a, b) => (a.id < b.id ? -1 : 1))) if (!onlyMissing || !map.has(n.id)) writeSideNote(ydoc, doc, n);
  }, SIDE_NOTES);
}

/** Lokale Randnotizen mit dem Stand im Y.Doc zusammenführen. `doc` ist der Text, zu dem die Positionen gehören sollen. */
export function mergeSideNotes(local: SideNote[], ydoc: Y.Doc, doc: PMNode): SideNote[] {
  const map = sideNoteMap(ydoc);
  // Fremde Werte können alles Mögliche sein (Gast mit Schreibrecht, Beschädigung): nie werfen, Unbrauchbares überspringen.
  const resolve = (id: string, stored: unknown): SideNote | null => {
    try {
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
      const [note] = parseSideNotes([stored]);
      if (!note) return null;
      const index = anchorIndex(ydoc, (stored as Stored).anchor);
      return { ...note, id, pos: index == null ? note.pos : blockPos(doc, index) };
    } catch {
      return null;
    }
  };
  const out: SideNote[] = [];
  const seen = new Set<string>();
  // Reihenfolge wie lokal, neue hinten an – sonst sähe gleicher Inhalt wie eine Änderung aus.
  for (const n of local) {
    seen.add(n.id);
    const stored = map.get(n.id);
    if (stored === undefined) out.push(n);
    else if (stored) {
      const r = resolve(n.id, stored);
      out.push(r ?? n); // Unlesbarer Fremdwert: lokaler Stand bleibt
    }
  }
  for (const id of [...map.keys()].sort()) {
    const stored = map.get(id);
    if (stored && !seen.has(id)) {
      const r = resolve(id, stored);
      if (r) out.push(r);
    }
  }
  return out;
}

/** Notiz-JSON aus dem Y.Doc: Text plus Randnotizen (`previous`: bisher gespeicherter Inhalt). Leer, wenn es keinen Text gibt. */
export function noteContent(ydoc: Y.Doc, schema: Schema, previous = ''): string {
  const frag = ydoc.getXmlFragment(TEXT);
  if (!frag.length) return '';
  const json = yXmlFragmentToProsemirrorJSON(frag) as object;
  const local = sideNotesOf(previous);
  if (!local.length && !sideNoteMap(ydoc).size) return JSON.stringify(json);
  let notes = local;
  try {
    notes = mergeSideNotes(local, ydoc, schema.nodeFromJSON(json));
  } catch (err) {
    console.warn('[Sync] Randnotizen ließen sich nicht zuordnen', err);
  }
  return JSON.stringify(notes.length ? { ...json, sideNotes: notes } : json);
}

/**
 * Randnotizen aus dem Notiz-JSON ins Y.Doc übernehmen – nur unbekannte. Ein gespeicherter Stand kann veraltet sein und darf neuere
 * Änderungen nicht zurückdrehen; geändert wird nur im Editor (`SideNotesSync`). Von Hand in einer Vault-Datei bearbeitete Randnotizen
 * wandern deshalb nicht mit.
 */
export function importSideNotes(ydoc: Y.Doc, schema: Schema, json: object | null) {
  const notes = sideNotesOf(json);
  if (!notes.length || !json) return;
  try {
    // Gegen den Text im Y.Doc, nicht gegen `json`: Dorthin zeigen die Anker.
    putSideNotes(ydoc, schema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment(TEXT))), notes, true);
  } catch (err) {
    console.warn('[Sync] Randnotizen ließen sich nicht übernehmen', err);
  }
}
