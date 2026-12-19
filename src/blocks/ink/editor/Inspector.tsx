/** Informationen der Handschrift: Werkzeug und Seite. */
import { useState } from 'react';
import { alertDialog } from '@/ui/Dialog';
import { Icon, type IconName } from '@/ui/Icon';
import { saveFile } from '@/platform/saveFile';
import { safeFilename } from '@/export/model';
import { InspectorTabs } from '@/blocks/workspace/InspectorTabs';
import { Row, Section, Seg, Select } from '@/blocks/workspace/ui';
import { PAGE_SIZES, PAPER_COLORS, SIZE_LABELS, type InkDoc, type InkPageAttrs, type PageSize } from '../model';
import { setPageAttrs, type InkRef } from '../ops';
import { exportInkPdf, exportPagePng, exportPageSvg } from './exportInk';
import { insertPdf } from './insertPdf';
import { TemplateGrid, ToolOptions } from './ToolOptions';
import type { ToolPrefs } from './toolState';

export type InkTab = 'tool' | 'page';
const TABS: { id: InkTab; label: string }[] = [
  { id: 'tool', label: 'Werkzeug' },
  { id: 'page', label: 'Seite' },
];

interface Props {
  tab: InkTab;
  setTab: (t: InkTab) => void;
  ink: InkRef;
  doc: InkDoc;
  index: number;
  prefs: ToolPrefs;
  update: (p: Partial<ToolPrefs> | ((p: ToolPrefs) => Partial<ToolPrefs>)) => void;
  fingerDraws: boolean;
  setFingerDraws: (v: boolean) => void;
  jump: (pageId: string) => void;
  /** Vollfenster aus einer Textnotiz: Export hier, in der Notizseite liegt er unter „Teilen“. */
  exportTitle?: string;
}

export function Inspector(p: Props) {
  return (
    <InspectorTabs tabs={TABS} tab={p.tab} setTab={p.setTab}>
      {p.tab === 'tool' ? <ToolOptions prefs={p.prefs} update={p.update} fingerDraws={p.fingerDraws} setFingerDraws={p.setFingerDraws} /> : <PageTab {...p} />}
    </InspectorTabs>
  );
}

function PageTab({ ink, doc, index, jump, exportTitle }: Props) {
  const [scope, setScope] = useState<'one' | 'all'>('one');
  const page = doc.pages[index] ?? doc.pages[0];
  if (!page) return null;
  const all = scope === 'all' && doc.pages.length > 1;
  const apply = (patch: Partial<InkPageAttrs>) => setPageAttrs(ink, all ? -1 : index, patch);
  // Ein Hintergrundbild (PDF-Seite) gibt die Größe vor, sonst würde es verzerrt.
  const fixed = all ? doc.pages.every((x) => x.bg) : !!page.bg;
  return (
    <div className="ws-tab">
      <Section title="Papier">
        {doc.pages.length > 1 && (
          <Row label="Gilt für" wide>
            <Seg label="Gilt für" value={scope} onChange={setScope} options={[{ id: 'one', label: `Seite ${index + 1}` }, { id: 'all', label: 'Alle Seiten' }]} />
          </Row>
        )}
        <TemplateGrid page={page} current={page.template} onPick={(template) => apply({ template })} />
        <Row label="Farbe">
          <div className="ik-palette">
            {PAPER_COLORS.map((c) => (
              <button key={c} type="button" className={`ik-swatch ik-paper${page.color === c ? ' is-active' : ''}`} style={{ background: c }} aria-label={`Papierfarbe ${c}`} aria-pressed={page.color === c} onClick={() => apply({ color: c })} />
            ))}
          </div>
        </Row>
      </Section>
      <Section title="Format">
        <Row label="Größe">
          <Select<PageSize> label="Seitengröße" value={page.size} disabled={fixed} onChange={(size) => apply({ size })} options={[...PAGE_SIZES, ...(page.size === 'custom' ? (['custom'] as const) : [])].map((s) => ({ id: s, label: SIZE_LABELS[s] }))} />
        </Row>
        <Row label="Ausrichtung">
          <Seg label="Ausrichtung" value={page.orientation} disabled={fixed || (!all && page.size === 'square')} onChange={(orientation) => apply({ orientation })} options={[{ id: 'portrait', label: 'Hoch' }, { id: 'landscape', label: 'Quer' }]} />
        </Row>
        {fixed && <p className="ws-hint-s">Das Hintergrundbild gibt die Größe vor.</p>}
        {!fixed && all && doc.pages.some((x) => x.bg) && <p className="ws-hint-s">Seiten mit Hintergrundbild behalten ihre Größe.</p>}
      </Section>
      <Section title="Hintergrund">
        <div className="ws-btnrow">
          <button type="button" className="ws-btn has-text" onClick={() => void insertPdf(ink, page.id).then((id) => id && jump(id))}>
            <Icon name="file" />
            <span>PDF einfügen …</span>
          </button>
          {page.bg && (
            <button type="button" className="ws-btn has-text" onClick={() => setPageAttrs(ink, index, { bg: '' })}>
              <span>Hintergrund entfernen</span>
            </button>
          )}
        </div>
        <p className="ws-hint-s">Die Seiten des PDFs kommen nach dieser Seite und lassen sich beschriften.</p>
      </Section>
      {exportTitle !== undefined && <ExportSection doc={doc} index={index} title={exportTitle || 'Handschrift'} />}
    </div>
  );
}

function ExportSection({ doc, index, title }: { doc: InkDoc; index: number; title: string }) {
  const [busy, setBusy] = useState(false);
  const page = doc.pages[index] ?? doc.pages[0];
  const base = safeFilename(title);
  const one = `${base} – Seite ${index + 1}`;
  const run = async (name: string, make: () => Promise<Blob>) => {
    setBusy(true);
    try {
      await saveFile(await make(), name);
    } catch (err) {
      console.error(err);
      await alertDialog('Der Export ist fehlgeschlagen.');
    } finally {
      setBusy(false);
    }
  };
  const btn = (icon: IconName, label: string, name: string, make: () => Promise<Blob>) => (
    <button type="button" className="ws-btn has-text" disabled={busy} onClick={() => void run(name, make)}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
  return (
    <Section title="Exportieren">
      <div className="ws-btnrow">
        {btn('file', 'PDF, alle Seiten', `${base}.pdf`, () => exportInkPdf(doc, title))}
        {btn('image', 'Diese Seite als PNG', `${one}.png`, () => exportPagePng(page, 3))}
        {btn('shapeLine', 'Diese Seite als SVG', `${one}.svg`, () => exportPageSvg(page))}
      </div>
    </Section>
  );
}
