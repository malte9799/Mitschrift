import { storage } from '@/storage';

/** Ab dieser Größe zeigt der Block einen Hinweis, lehnt den Upload aber nicht ab. */
export const LARGE_FILE_WARNING_BYTES = 20 * 1024 * 1024;

const urlCache = new Map<string, Promise<string>>();

/** Legt eine beliebige Datei lokal ab und liefert ihre Metadaten (Name, Typ, Größe) plus die `fileId`. */
export async function storeAttachment(file: File): Promise<{ fileId: string; name: string; mimeType: string; size: number }> {
  const fileId = await storage.putFile(file, { name: file.name, mimeType: file.type });
  return { fileId, name: file.name || 'Datei', mimeType: file.type || 'application/octet-stream', size: file.size };
}

/**
 * Löst eine `fileId` in eine Blob-URL auf (für Download-Link/Vorschau), einmal pro Sitzung gecacht.
 * Weicht der Typ des gespeicherten Blobs von `mimeType` ab (oder fehlt), wird er gesetzt – sonst lädt der Browser z. B. ein
 * PDF herunter, statt es in der Vorschau anzuzeigen.
 */
export function resolveAttachmentUrl(fileId: string, mimeType?: string): Promise<string> {
  let url = urlCache.get(fileId);
  if (!url) {
    url = storage.getFile(fileId).then((blob) => {
      if (!blob) return '';
      const typed = mimeType && blob.type !== mimeType ? new Blob([blob], { type: mimeType }) : blob;
      return URL.createObjectURL(typed);
    });
    urlCache.set(fileId, url);
  }
  return url;
}

/** „1,4 MB“ – grobe, für Menschen lesbare Größenangabe. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[i]}`;
}

export type PreviewKind = 'pdf' | 'image' | 'video' | 'audio' | 'text' | 'sheet' | 'doc' | 'slides' | 'archive';

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|yaml|yml|log|ini|toml|tex|py|js|ts|tsx|jsx|java|c|cpp|h|cs|go|rs|rb|php|sh|sql|html|css)$/i;

/** Welche Art Vorschau eine Datei bekommt – `null`, wenn es keine gibt (Pages, Keynote, Binärdateien …). */
export function previewKind(mimeType: string, name: string): PreviewKind | null {
  const m = mimeType.toLowerCase();
  if (m === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  // Office-Formate zuerst: CSV wäre sonst „Text“.
  if (/\.(xlsx|xlsm|csv|tsv)$/i.test(name) || m === 'text/csv' || m === 'text/tab-separated-values' || m.includes('spreadsheetml')) return 'sheet';
  if (/\.docx$/i.test(name) || m.includes('wordprocessingml')) return 'doc';
  if (/\.pptx$/i.test(name) || m.includes('presentationml')) return 'slides';
  if (/\.zip$/i.test(name) || m === 'application/zip' || m === 'application/x-zip-compressed') return 'archive';
  if (m.startsWith('text/') || m === 'application/json' || m === 'application/xml' || TEXT_EXT.test(name)) return 'text';
  return null;
}
