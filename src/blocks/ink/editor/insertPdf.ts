/** „PDF einfügen“: Seiten eines PDFs nach einer Seite der Handschrift. */
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { setVaultImportProgress } from '@/import/vaultProgress';
import { importPdf, PdfCancelled, PDF_CONFIRM_PAGES, PDF_PROGRESS_PAGES } from '@/import/ink/pdf';
import { insertPages, readInk, type InkRef } from '../ops';

function pickPdf(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,application/pdf';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** PDF wählen und seine Seiten nach der Seite `afterId` einfügen (ein Rückgängig-Schritt). Gibt die erste neue Seiten-ID zurück. */
export async function insertPdf(ink: InkRef, afterId: string): Promise<string | null> {
  const file = await pickPdf();
  if (!file) return null;
  try {
    const r = await importPdf(file, {
      confirmPages: (n) => (n > PDF_CONFIRM_PAGES ? confirmDialog(`Das PDF hat ${n} Seiten. Das Einfügen kann dauern und braucht viel Speicher. Fortfahren?`, { confirmLabel: 'Einfügen' }) : Promise.resolve(true)),
      onProgress: (done, total) => setVaultImportProgress(total > PDF_PROGRESS_PAGES ? { phase: 'pdf', done, total } : null),
    });
    // Erst jetzt die Stelle suchen: Während des Lesens können Seiten dazugekommen oder verschoben sein.
    const pages = readInk(ink)?.pages ?? [];
    const at = pages.findIndex((p) => p.id === afterId);
    if (!insertPages(ink, at < 0 ? pages.length : at + 1, r.doc.pages)) {
      setVaultImportProgress(null);
      await alertDialog('Das PDF wurde nicht eingefügt, weil die Notiz inzwischen geschlossen oder gesperrt wurde.');
      return null;
    }
    setVaultImportProgress(null);
    const note = r.skipped.annotations ? ` ${r.skipped.annotations === 1 ? '1 PDF-Anmerkung wurde' : `${r.skipped.annotations} PDF-Anmerkungen wurden`} nicht übernommen.` : '';
    await alertDialog(`${r.doc.pages.length === 1 ? '1 Seite' : `${r.doc.pages.length} Seiten`} eingefügt. PDF-Seiten liegen als Bild nur auf diesem Gerät.${note}`);
    return r.doc.pages[0]?.id ?? null;
  } catch (err) {
    if (err instanceof PdfCancelled) return null;
    console.error(err);
    setVaultImportProgress(null);
    await alertDialog(`PDF konnte nicht eingefügt werden${err instanceof Error && err.message ? `: ${err.message}` : '.'}`);
    return null;
  } finally {
    setVaultImportProgress(null);
  }
}
