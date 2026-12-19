import type { Note } from '@/storage';

/*
 * Ordner sind Pfade („Schule/Mathe“) im Feld `folder` einer Notiz – keine eigene Entität. So wandern sie mit Sync, Backup und
 * Transfer von selbst mit. Nur Notizen der obersten Ebene tragen einen Ordner; Unterseiten liegen dort, wo ihre oberste Notiz liegt.
 */

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

export const folderName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const parentFolder = (path: string): string | null => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : null);
export const joinFolder = (parent: string | null, name: string) => (parent ? `${parent}/${name}` : name);
/** „Schule/Mathe“ → „Schule › Mathe“ (Anzeige). */
export const folderLabel = (path: string) => path.split('/').join(' › ');

/** Übersicht „Alle Dokumente“, gefiltert auf einen Ordner samt Unterordnern. */
export const folderHref = (path: string) => `/?q=${encodeURIComponent(`ordner:"${path}"`)}`;

/** Liegt `path` in `folder` (oder ist es der Ordner selbst)? */
export const isInFolder = (path: string | null, folder: string) => path === folder || !!path?.startsWith(`${folder}/`);

/** Alle Ebenen eines Pfads: „a/b/c“ → „a“, „a/b“, „a/b/c“. */
export function folderLevels(path: string): string[] {
  const parts = path.split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** Eingabe zu einem Ordnernamen machen; „/“ trennt Ebenen, Anführungszeichen begrenzen ihn in der Suche. Leer = ungültig. */
export const cleanFolderName = (name: string) => name.replace(/\s*\/+\s*/g, '-').replace(/"/g, '').replace(/\s+/g, ' ').trim();

/** `path` beim Umbenennen/Verschieben von `from` nach `to` anpassen (samt Unterordnern); sonst unverändert. */
export const rewriteFolder = (path: string, from: string, to: string) => (isInFolder(path, from) ? to + path.slice(from.length) : path);

const indexCache = new WeakMap<Note[], Map<string, string | null>>();

/** Ordner jeder Notiz; Unterseiten erben den ihrer obersten Notiz. Je Notizliste einmal berechnet. */
export function folderIndex(notes: Note[]): Map<string, string | null> {
  const cached = indexCache.get(notes);
  if (cached) return cached;
  const byId = new Map(notes.map((n) => [n.id, n]));
  const out = new Map<string, string | null>();
  for (const n of notes) {
    const chain: string[] = [];
    const seen = new Set<string>();
    let cur = n;
    while (!out.has(cur.id) && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.push(cur.id);
      const parent = cur.parentId ? byId.get(cur.parentId) : undefined;
      if (!parent) break;
      cur = parent;
    }
    const folder = out.has(cur.id) ? out.get(cur.id)! : cur.folder || null;
    for (const id of chain) out.set(id, folder);
  }
  indexCache.set(notes, out);
  return out;
}

export const folderOf = (note: Note, notes: Note[]): string | null => {
  const index = folderIndex(notes);
  return index.has(note.id) ? index.get(note.id)! : note.folder || null;
};

/** Alle Ordner: angelegte und solche, in denen Notizen liegen, samt ihrer Oberordner; alphabetisch, Unterordner nach ihrem Ordner. */
export function allFolders(notes: Note[], registered: string[]): string[] {
  const set = new Set<string>();
  const add = (p: string) => folderLevels(p).forEach((l) => set.add(l));
  registered.forEach(add);
  for (const f of folderIndex(notes).values()) if (f) add(f);
  return [...set].sort((a, b) => {
    const x = a.split('/');
    const y = b.split('/');
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const c = collator.compare(x[i], y[i]) || (x[i] < y[i] ? -1 : x[i] > y[i] ? 1 : 0);
      if (c) return c;
    }
    return x.length - y.length;
  });
}

/** Vorhandener Ordner mit diesem Pfad, Groß-/Kleinschreibung egal. */
export const findFolder = (folders: string[], path: string) => folders.find((f) => f.toLocaleLowerCase('de') === path.toLocaleLowerCase('de'));
