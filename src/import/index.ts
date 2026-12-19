import { storage } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { notifyTagsChanged } from '@/hooks/useTags';
import { notifyPropertiesChanged } from '@/hooks/useProperties';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { plural } from '@/ui/plural';
import { buildImport, countImport, toImportFiles } from './markdown';
import { inkToJSON } from '@/blocks/ink/model';
import { INK_IMPORT_ACCEPT, isPdfFile, parseInkFile } from './ink';
import { importPdf, PdfCancelled, PDF_CONFIRM_PAGES, PDF_PROGRESS_PAGES } from './ink/pdf';
import { setVaultImportProgress } from './vaultProgress';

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

function pickInk(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = INK_IMPORT_ACCEPT;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Menü „Handschrift importieren“: Xournal++/Xournal/InkML-Dateien und PDFs, je Datei eine neue Handschrift-Notiz. Gibt die Id der ersten neuen Notiz zurück. */
export async function runInkImport(): Promise<string | undefined> {
  try {
    const files = await pickInk();
    if (!files.length) return;
    let created = 0;
    let firstId: string | undefined;
    const sk = { images: 0, texts: 0, backgrounds: 0, traces: 0 };
    let pdfNotes = 0;
    let pdfAnnots = 0;
    let cancelled = 0;
    const errors: string[] = [];
    for (const f of files) {
      try {
        let r;
        if (isPdfFile(f)) {
          try {
            const p = await importPdf(f, {
              confirmPages: (n) => (n > PDF_CONFIRM_PAGES ? confirmDialog(`„${f.name}“ hat ${n} Seiten. Der Import kann dauern und braucht viel Speicher. Fortfahren?`, { confirmLabel: 'Importieren' }) : Promise.resolve(true)),
              onProgress: (done, total) => setVaultImportProgress(total > PDF_PROGRESS_PAGES ? { phase: 'pdf', done, total } : null),
            });
            r = { ...p, skipped: { images: 0, texts: 0, backgrounds: 0, traces: 0 } };
            pdfNotes++;
            pdfAnnots += p.skipped.annotations;
          } finally {
            setVaultImportProgress(null);
          }
        } else r = await parseInkFile(f);
        const note = await storage.createNote({ title: r.title, content: JSON.stringify({ type: 'doc', content: [inkToJSON(r.doc)] }) });
        firstId ??= note.id;
        created++;
        sk.images += r.skipped.images;
        sk.texts += r.skipped.texts;
        sk.backgrounds += r.skipped.backgrounds;
        sk.traces += r.skipped.traces;
      } catch (err) {
        if (err instanceof PdfCancelled) {
          cancelled++;
          continue;
        }
        errors.push(`${f.name}: ${err instanceof Error && err.message ? err.message : 'nicht lesbar'}`);
      }
    }
    if (created) notifyNotesChanged();
    const skipped = [
      sk.images ? plural(sk.images, 'Bild', 'Bilder') : '',
      sk.texts ? plural(sk.texts, 'Textfeld', 'Textfelder') : '',
      sk.backgrounds ? (sk.backgrounds === 1 ? '1 PDF-Hintergrund' : `${sk.backgrounds} PDF-Hintergründe`) : '',
      sk.traces ? plural(sk.traces, 'nicht lesbarer Strich', 'nicht lesbare Striche') : '',
      pdfAnnots ? plural(pdfAnnots, 'PDF-Anmerkung', 'PDF-Anmerkungen') : '',
    ].filter(Boolean);
    const msg = [
      created ? `${plural(created, 'Notiz', 'Notizen')} importiert.` : cancelled ? 'Import abgebrochen.' : 'Es wurde nichts importiert.',
      skipped.length ? `Übersprungen: ${skipped.join(', ')}.` : '',
      pdfNotes ? 'PDF-Seiten liegen als Bild nur auf diesem Gerät, bis Dateien abgeglichen werden.' : '',
      errors.length ? `Nicht gelesen: ${errors.join('; ')}` : '',
    ].filter(Boolean);
    await alertDialog(msg.join(' '));
    return firstId;
  } catch (err) {
    console.error(err);
    await alertDialog(`Import fehlgeschlagen${err instanceof Error && err.message ? `: ${err.message}` : '.'}`);
  }
}
