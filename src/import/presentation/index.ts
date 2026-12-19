import { importKeynote } from './keynote';
import { importOdp } from './odp';
import { importPptx } from './pptx';
import { type ImportContext, type ImportResult, PresentationImportError } from './units';

export { PresentationImportError } from './units';
export type { ImportResult } from './units';

export const PRESENTATION_EXTENSIONS = ['pptx', 'ppsx', 'potx', 'pptm', 'ppsm', 'odp', 'otp', 'fodp', 'key', 'ppt'];
export const isPresentationFile = (name: string) => PRESENTATION_EXTENSIONS.includes(name.split('.').pop()?.toLowerCase() ?? '');

const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';
const baseName = (name: string) => name.replace(/\.[^.]+$/, '');

async function defaultContext(): Promise<ImportContext> {
  const { storeImage } = await import('@/editor/image/files');
  return { storeImage, yieldUi: () => new Promise((r) => setTimeout(r, 0)) };
}

/** Liest eine Präsentationsdatei (PowerPoint, OpenDocument, Keynote) und liefert Titel, Präsentation und Hinweise. */
export async function importPresentationFile(file: File, ctx?: ImportContext): Promise<ImportResult> {
  const ext = extOf(file.name);
  if (ext === 'ppt') throw new PresentationImportError('Das alte PowerPoint-Format (.ppt) wird nicht unterstützt. Speichere die Datei in PowerPoint oder Keynote als .pptx (Ablage › Speichern unter) und importiere sie dann.');
  if (ext === 'fodp') throw new PresentationImportError('Flache OpenDocument-Dateien (.fodp) werden nicht unterstützt. Speichere sie als .odp.');
  const c = ctx ?? (await defaultContext());
  const bytes = new Uint8Array(await file.arrayBuffer());
  let res: ImportResult;
  if (ext === 'key') res = await importKeynote(bytes, c);
  else if (ext === 'odp' || ext === 'otp') res = await importOdp(bytes, c);
  else if (['pptx', 'ppsx', 'potx', 'pptm', 'ppsm'].includes(ext)) res = await importPptx(bytes, c);
  else throw new PresentationImportError(`Das Dateiformat „.${ext}“ kennt Mitschrift nicht. Unterstützt: .pptx, .ppsx, .odp und eingeschränkt .key.`);
  return { ...res, title: res.title || baseName(file.name) };
}
