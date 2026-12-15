import { storage } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { notifyTagsChanged } from '@/hooks/useTags';
import { notifyPropertiesChanged } from '@/hooks/useProperties';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { plural } from '@/ui/plural';
import { buildImport, countImport, toImportFiles } from './markdown';

export type ImportKind = 'files' | 'folder';

function pick(kind: ImportKind): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    if (kind === 'folder') input.setAttribute('webkitdirectory', '');
    else input.accept = '.md,.markdown,text/markdown,image/*';
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Menü „Importieren“: Dateien oder einen ganzen Ordner (Obsidian-Vault, entpackter Notion-Export) wählen und als Notizen anlegen. */
export async function runImport(kind: ImportKind) {
  try {
    const files = toImportFiles(await pick(kind));
    if (!files.length) return;
    const { notes, images } = countImport(files);
    if (!notes) {
      await alertDialog('In der Auswahl liegen keine Markdown-Dateien (.md). Bei einem Notion-Export zuerst die ZIP-Datei entpacken und den Ordner wählen.');
      return;
    }
    const ok = await confirmDialog(
      `${plural(notes, 'Notiz', 'Notizen')}${images ? ` und ${plural(images, 'Bild', 'Bilder')}` : ''} importieren? ` +
        'Ordner werden zu Unterseiten oder Tags, [[Verweise]] zu Links. Deine vorhandenen Notizen bleiben unberührt; ein zweiter Import derselben Dateien legt Kopien an.',
      { confirmLabel: 'Importieren' },
    );
    if (!ok) return;
    const { dump, summary } = await buildImport(files, await storage.listTags(), await storage.listProperties());
    await storage.mergeAll(dump);
    notifyNotesChanged();
    notifyTagsChanged();
    notifyPropertiesChanged();
    const parts = [
      `${plural(summary.notes, 'Notiz', 'Notizen')} importiert`,
      summary.images ? plural(summary.images, 'Bild', 'Bilder') : '',
      summary.tags ? plural(summary.tags, 'neuer Tag', 'neue Tags') : '',
      summary.properties ? plural(summary.properties, 'neue Eigenschaft', 'neue Eigenschaften') : '',
    ].filter(Boolean);
    const notes2 = [
      summary.unresolvedLinks ? `${plural(summary.unresolvedLinks, 'Verweis', 'Verweise')} ohne Ziel blieb als Text stehen.` : '',
      summary.skipped ? `${plural(summary.skipped, 'andere Datei', 'andere Dateien')} (z. B. PDF, CSV) wurde übersprungen.` : '',
    ].filter(Boolean);
    await alertDialog(`${parts.join(', ')}. ${notes2.join(' ')}`.trim());
  } catch (err) {
    console.error(err);
    await alertDialog(`Import fehlgeschlagen${err instanceof Error && err.message ? `: ${err.message}` : '.'}`);
  }
}
