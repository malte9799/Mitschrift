/** Menüs der Leiste: Papier der Seite, Export. */
import { useState } from 'react';
import { Icon } from '@/ui/Icon';
import { alertDialog, confirmDialog } from '@/ui/Dialog';
import { setVaultImportProgress } from '@/import/vaultProgress';
import { saveFile } from '@/platform/saveFile';
import { safeFilename } from '@/export/model';
import { PAGE_SIZES, PAGE_TEMPLATES, PAPER_COLORS, SIZE_LABELS, TEMPLATE_LABELS, type InkDoc, type InkPageAttrs } from '../model';
import { importPdf, PdfCancelled, PDF_CONFIRM_PAGES, PDF_PROGRESS_PAGES } from '@/import/ink/pdf';
import { insertPages, setPageAttrs, type InkRef } from '../ops';
import { exportInkPdf, exportPagePng, exportPageSvg } from './exportInk';

/** Vorlage, Größe, Ausrichtung und Papierfarbe – für diese Seite oder alle. */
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

/** PDF wählen und seine Seiten nach der aktuellen Seite einfügen (ein Rückgängig-Schritt). */
async function insertPdf(ink: InkRef, after: number) {
  const file = await pickPdf();
  if (!file) return;
  try {
    try {
      const r = await importPdf(file, {
        confirmPages: (n) => (n > PDF_CONFIRM_PAGES ? confirmDialog(`Das PDF hat ${n} Seiten. Das Einfügen kann dauern und braucht viel Speicher. Fortfahren?`, { confirmLabel: 'Einfügen' }) : Promise.resolve(true)),
        onProgress: (done, total) => setVaultImportProgress(total > PDF_PROGRESS_PAGES ? { phase: 'pdf', done, total } : null),
      });
      insertPages(ink, after + 1, r.doc.pages);
      const note = r.skipped.annotations ? ` ${r.skipped.annotations === 1 ? '1 PDF-Anmerkung' : `${r.skipped.annotations} PDF-Anmerkungen`} wurden nicht übernommen.` : '';
      await alertDialog(`${r.doc.pages.length === 1 ? '1 Seite' : `${r.doc.pages.length} Seiten`} eingefügt. PDF-Seiten liegen als Bild nur auf diesem Gerät, bis Dateien abgeglichen werden.${note}`);
    } catch (err) {
      if (!(err instanceof PdfCancelled)) throw err;
    } finally {
      setVaultImportProgress(null);
    }
  } catch (err) {
    console.error(err);
    await alertDialog(`PDF konnte nicht eingefügt werden${err instanceof Error && err.message ? `: ${err.message}` : '.'}`);
  }
}

export function PageMenu({ ink, doc, pageIndex, onClose }: { ink: InkRef; doc: InkDoc; pageIndex: number; onClose?: () => void }) {
  const [all, setAll] = useState(false);
  const page = doc.pages[pageIndex] ?? doc.pages[0];
  if (!page) return null;
  const apply = (patch: Partial<InkPageAttrs>) => setPageAttrs(ink, all ? -1 : pageIndex, patch);
  return (
    <div className="ik-menu">
      <div className="ik-seg" role="group" aria-label="Gilt für">
        <button type="button" className={!all ? 'is-active' : ''} aria-pressed={!all} onClick={() => setAll(false)}>
          Diese Seite
        </button>
        <button type="button" className={all ? 'is-active' : ''} aria-pressed={all} onClick={() => setAll(true)}>
          Alle Seiten
        </button>
      </div>
      <div className="ik-menu-label">Vorlage</div>
      <div className="ik-menu-grid">
        {PAGE_TEMPLATES.map((t) => (
          <button key={t} type="button" className={`ik-chip${page.template === t ? ' is-active' : ''}`} aria-pressed={page.template === t} onClick={() => apply({ template: t })}>
            {TEMPLATE_LABELS[t]}
          </button>
        ))}
      </div>
      <div className="ik-menu-label">Größe</div>
      <div className="ik-menu-grid">
        {PAGE_SIZES.map((s) => (
          <button key={s} type="button" className={`ik-chip${page.size === s ? ' is-active' : ''}`} aria-pressed={page.size === s} onClick={() => apply({ size: s })}>
            {SIZE_LABELS[s]}
          </button>
        ))}
      </div>
      <div className="ik-seg" role="group" aria-label="Ausrichtung">
        <button type="button" className={page.orientation === 'portrait' ? 'is-active' : ''} aria-pressed={page.orientation === 'portrait'} onClick={() => apply({ orientation: 'portrait' })}>
          Hochformat
        </button>
        <button type="button" className={page.orientation === 'landscape' ? 'is-active' : ''} aria-pressed={page.orientation === 'landscape'} onClick={() => apply({ orientation: 'landscape' })}>
          Querformat
        </button>
      </div>
      <div className="ik-menu-label">Papierfarbe</div>
      <div className="ik-menu-grid">
        {PAPER_COLORS.map((c) => (
          <button key={c} type="button" className={`ik-swatch ik-paper${page.color === c ? ' is-active' : ''}`} style={{ background: c }} aria-label={`Papierfarbe ${c}`} aria-pressed={page.color === c} onClick={() => apply({ color: c })} />
        ))}
      </div>
      <div className="ik-menu-label">Hintergrund</div>
      {page.bg && (
        <button type="button" className="b-pop-item ik-pop-item" onClick={() => { setPageAttrs(ink, pageIndex, { bg: '' }); onClose?.(); }}>
          <Icon name="image" />
          <span>Hintergrund entfernen</span>
        </button>
      )}
      <button type="button" className="b-pop-item ik-pop-item" onClick={() => { onClose?.(); void insertPdf(ink, pageIndex); }}>
        <Icon name="file" />
        <span>PDF einfügen …</span>
      </button>
    </div>
  );
}

export function ExportMenu({ doc, pageIndex, title, onDone }: { doc: InkDoc; pageIndex: number; title: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const page = doc.pages[pageIndex] ?? doc.pages[0];
  const base = safeFilename(title || 'Handschrift');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      onDone();
    } catch {
      await alertDialog('Der Export ist fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };
  const n = pageIndex + 1;
  return (
    <div className="ik-menu">
      <button type="button" className="b-pop-item ik-pop-item" disabled={busy} onClick={() => run(async () => void (await saveFile(await exportInkPdf(doc, title || 'Handschrift'), `${base}.pdf`)))}>
        <Icon name="file" />
        <span>Alle Seiten als PDF</span>
      </button>
      <button type="button" className="b-pop-item ik-pop-item" disabled={busy || !page} onClick={() => run(async () => void (await saveFile(await exportPagePng(page, 3), `${base} – Seite ${n}.png`)))}>
        <Icon name="image" />
        <span>Seite {n} als Bild (PNG)</span>
      </button>
      <button type="button" className="b-pop-item ik-pop-item" disabled={busy || !page} onClick={() => run(async () => void (await saveFile(exportPageSvg(page), `${base} – Seite ${n}.svg`)))}>
        <Icon name="shapeLine" />
        <span>Seite {n} als Vektor (SVG)</span>
      </button>
    </div>
  );
}
