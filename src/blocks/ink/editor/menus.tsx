/** Menüs der Leiste: Papier der Seite, Export. */
import { useState } from 'react';
import { Icon } from '@/ui/Icon';
import { alertDialog } from '@/ui/Dialog';
import { saveFile } from '@/platform/saveFile';
import { safeFilename } from '@/export/model';
import { PAGE_SIZES, PAGE_TEMPLATES, PAPER_COLORS, SIZE_LABELS, TEMPLATE_LABELS, type InkDoc, type InkPageAttrs } from '../model';
import { setPageAttrs, type InkRef } from '../ops';
import { exportInkPdf, exportPagePng, exportPageSvg } from './exportInk';

/** Vorlage, Größe, Ausrichtung und Papierfarbe – für diese Seite oder alle. */
export function PageMenu({ ink, doc, pageIndex }: { ink: InkRef; doc: InkDoc; pageIndex: number }) {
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
