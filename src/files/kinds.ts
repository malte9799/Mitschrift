/** Grobe Dateikategorien für Filter und Speicher-Aufschlüsselung. */
export type FileCategory = 'image' | 'pdf' | 'sheet' | 'doc' | 'slides' | 'audio' | 'video' | 'archive' | 'text' | 'other';

export const CATEGORY_LABEL: Record<FileCategory, string> = {
  image: 'Bilder',
  pdf: 'PDF',
  sheet: 'Tabellen',
  doc: 'Dokumente',
  slides: 'Präsentationen',
  audio: 'Audio',
  video: 'Video',
  archive: 'Archive',
  text: 'Text & Code',
  other: 'Sonstiges',
};

/** Reihenfolge in Legende und Filter. */
export const CATEGORY_ORDER: FileCategory[] = ['image', 'pdf', 'doc', 'sheet', 'slides', 'audio', 'video', 'archive', 'text', 'other'];

export function categoryOf(mimeType = '', name = ''): FileCategory {
  const m = mimeType.toLowerCase();
  if (m.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|heic|avif|bmp)$/i.test(name)) return 'image';
  if (m === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (m.includes('spreadsheet') || m === 'text/csv' || /\.(xlsx?|xlsm|ods|csv|tsv|numbers)$/i.test(name)) return 'sheet';
  if (m.includes('wordprocessing') || m === 'application/msword' || /\.(docx?|odt|rtf|pages)$/i.test(name)) return 'doc';
  if (m.includes('presentation') || /\.(pptx?|odp|key)$/i.test(name)) return 'slides';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('video/')) return 'video';
  if (/zip|compressed|tar|7z|rar/.test(m) || /\.(zip|tar|gz|7z|rar)$/i.test(name)) return 'archive';
  if (m.startsWith('text/') || m === 'application/json' || /\.(txt|md|json|xml|ya?ml|js|ts|py|java|c|cpp|html|css|sql|sh)$/i.test(name)) return 'text';
  return 'other';
}

/** Farben der Aufschlüsselung (Reihenfolge wie `CATEGORY_ORDER`). */
export const CATEGORY_COLOR: Record<FileCategory, string> = {
  image: '#5b8def',
  pdf: '#e5645c',
  doc: '#4aa3c9',
  sheet: '#3fae7a',
  slides: '#e8944a',
  audio: '#a07be0',
  video: '#d96fa8',
  archive: '#8a8a94',
  text: '#c9b84a',
  other: '#6b6b75',
};
