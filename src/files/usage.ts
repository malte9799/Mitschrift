import { storage } from '@/storage';
import { categoryOf, type FileCategory } from './kinds';

export interface ManagedFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  category: FileCategory;
  /** Notizen (auch im Papierkorb), in denen die Datei vorkommt. */
  usedIn: { id: string; title: string; trashed: boolean }[];
}

export interface FileOverview {
  files: ManagedFile[];
  /** Größe der Notiztexte (ohne Dateien), grob in Bytes. */
  notesBytes: number;
  notesCount: number;
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'application/pdf': 'pdf' };

/**
 * Liest alle Dateien samt Verwendung. Verweise stehen als `fileId` in den Notiz-JSONs (Bilder, Anhänge, Galerie,
 * Whiteboard, Code-Dateien …) – es genügt, den Notiztext nach der ID zu durchsuchen.
 */
export async function loadFileOverview(): Promise<FileOverview> {
  const [metas, notes, trash] = await Promise.all([storage.listFiles(), storage.listNotes(), storage.listTrash()]);
  const all = [...notes.map((n) => ({ n, trashed: false })), ...trash.map((n) => ({ n, trashed: true }))];
  const files = metas.map<ManagedFile>((m) => {
    const mimeType = m.mimeType ?? '';
    const name = m.name || `${mimeType.startsWith('image/') ? 'Bild' : 'Datei'} ${m.id.slice(0, 8)}${EXT[mimeType] ? `.${EXT[mimeType]}` : ''}`;
    return {
      id: m.id,
      name,
      mimeType,
      size: m.size ?? 0,
      category: categoryOf(mimeType, name),
      usedIn: all.filter(({ n }) => n.content.includes(m.id)).map(({ n, trashed }) => ({ id: n.id, title: n.title || 'Ohne Titel', trashed })),
    };
  });
  return { files, notesBytes: all.reduce((s, { n }) => s + n.content.length + n.title.length, 0), notesCount: notes.length };
}
