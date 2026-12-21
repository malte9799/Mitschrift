import { parseInkml } from './inkml';
import { parseXournal, type InkImport } from './xournal';

export type { InkImport };
export const INK_IMPORT_ACCEPT = '.xopp,.xoj,.inkml,.pdf,application/pdf';

export const isPdfFile = (f: File) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';

/** Liest eine Handschrift-Datei (Xournal++/Xournal oder InkML) anhand der Endung. */
export async function parseInkFile(file: File): Promise<InkImport> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext === 'xopp' || ext === 'xoj') return parseXournal(bytes, file.name);
  if (ext === 'inkml') return parseInkml(bytes, file.name);
  if (ext === 'pdf') throw new Error('PDF-Dateien liest importPdf.');
  throw new Error('Dieses Format wird nicht unterstützt.');
}
