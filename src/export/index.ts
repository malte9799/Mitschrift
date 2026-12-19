import { isTauri } from '@/platform';
import { saveFile } from '@/platform/saveFile';
import { storage, type Note } from '@/storage';
import { noteKind, type NoteKind } from '@/app/noteKind';
import { inkFromJSON } from '@/blocks/ink/model';
import { toHtml } from './html';
import { collectAssets, safeFilename, textOf, untitled, type ExportDoc, type PMNode } from './model';
import { termsInText } from '@/glossary/match';
import { toRtf } from './rtf';
import { toMarkdown, toPlainText } from './text';

export type ExportFormat = 'pdf' | 'md' | 'html' | 'txt' | 'rtf' | 'png' | 'svg' | 'print';

const textFormats: { format: ExportFormat; label: string }[] = [
  { format: 'pdf', label: 'PDF …' },
  { format: 'md', label: 'Markdown' },
  { format: 'html', label: 'HTML' },
  { format: 'txt', label: 'Reiner Text' },
  { format: 'rtf', label: 'Rich Text (RTF)' },
];

/** Handschrift: Text-Formate enthielten nur einen Platzhalter, dafür gibt es die aktuelle Seite als Bild. */
const inkFormats: typeof textFormats = [
  { format: 'pdf', label: 'PDF (alle Seiten)' },
  { format: 'png', label: 'Aktuelle Seite als Bild (PNG)' },
  { format: 'svg', label: 'Aktuelle Seite als Vektor (SVG)' },
  { format: 'html', label: 'HTML' },
];

export const exportFormatsFor = (kind: NoteKind) => (kind === 'ink' ? inkFormats : textFormats);

const files: Record<Exclude<ExportFormat, 'pdf' | 'print' | 'png' | 'svg'>, { ext: string; mime: string; build: (d: ExportDoc) => string }> = {
  md: { ext: 'md', mime: 'text/markdown', build: toMarkdown },
  html: { ext: 'html', mime: 'text/html', build: toHtml },
  txt: { ext: 'txt', mime: 'text/plain', build: toPlainText },
  rtf: { ext: 'rtf', mime: 'application/rtf', build: toRtf },
};

function download(text: string, filename: string, mime: string) {
  return saveFile(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

/**
 * Druckt ein HTML-Dokument über einen unsichtbaren iframe. Im Druckdialog
 * „Als PDF sichern“ wählen – so bleibt Text durchsuchbar und scharf.
 */
function printHtml(html: string, title: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:1000px;border:0';
  // Ohne allow-scripts: Skripte im Dokument laufen nie. allow-same-origin, damit der Parent print() aufrufen
  // und Bilder/Fonts abwarten kann; allow-modals, damit der Druckdialog erscheinen darf.
  frame.setAttribute('sandbox', 'allow-modals allow-same-origin');
  frame.srcdoc = html;
  document.body.append(frame);

  frame.addEventListener('load', async () => {
    const win = frame.contentWindow;
    if (!win) return frame.remove();
    await Promise.all([...win.document.images].map((img) => img.decode().catch(() => undefined)));
    await Promise.race([win.document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]);

    // Chrome/Safari schlagen den Dokumenttitel als Dateinamen vor.
    const prevTitle = document.title;
    document.title = title;
    const cleanup = () => {
      document.title = prevTitle;
      frame.remove();
    };
    win.addEventListener('afterprint', () => setTimeout(cleanup, 100), { once: true });
    setTimeout(cleanup, 60_000);
    win.focus();
    win.print();
  });
}

/**
 * In der Desktop-App tut `print()` im iframe nichts (WKWebView). Dort öffnet die App ein eigenes Fenster mit dem
 * Export und darin den Druckdialog des Systems (siehe `src-tauri/src/print.rs`).
 */
async function printInApp(html: string, title: string) {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('print_html', { html, title });
}

/** Handschrift als PDF (eine PDF-Seite je Seite, ohne Druckdialog) bzw. die Seite `index` als Bild. */
async function exportInk(note: Note, format: 'pdf' | 'png' | 'svg', content: PMNode, index: number) {
  const node = content.content?.find((n) => n.type === 'ink');
  const ink = node && inkFromJSON(node as Parameters<typeof inkFromJSON>[0]);
  if (!ink?.pages.length) throw new Error('Diese Notiz enthält keine Handschrift');
  const { exportInkPdf, exportPagePng, exportPageSvg } = await import('@/blocks/ink/editor/exportInk');
  const name = safeFilename(note.title);
  if (format === 'pdf') return void (await saveFile(await exportInkPdf(ink, untitled(note.title)), `${name}.pdf`));
  const i = Math.max(0, Math.min(index, ink.pages.length - 1));
  const blob = format === 'png' ? await exportPagePng(ink.pages[i], 3) : await exportPageSvg(ink.pages[i]);
  await saveFile(blob, `${name} – Seite ${i + 1}.${format}`);
}

/** Exportiert eine Notiz; `doc` ist der aktuelle Editor-Inhalt, `index` die aktuelle Seite (Handschrift), falls vorhanden. */
export async function exportNote(note: Note, format: ExportFormat, doc?: PMNode, index = 0) {
  const content: PMNode = doc ?? (note.content ? JSON.parse(note.content) : { type: 'doc', content: [] });
  if (format === 'png' || format === 'svg' || (format === 'pdf' && noteKind(note) === 'ink')) return exportInk(note, format, content, index);
  const rich = format === 'pdf' || format === 'print' || format === 'html';
  const [assets, allTags, terms] = await Promise.all([
    collectAssets(content, { png: format === 'rtf', mermaid: rich, math: rich }),
    storage.listTags(),
    storage.listTerms(),
  ]);
  assets.glossary = { all: terms, used: termsInText(terms, textOf(content)) };
  const tags = note.tags.map((id) => allTags.find((t) => t.id === id)?.name).filter((n): n is string => !!n);
  const data: ExportDoc = { title: note.title, tags, doc: content, assets };

  if (format === 'pdf' || format === 'print') {
    if (isTauri) await printInApp(toHtml(data), untitled(note.title));
    else printHtml(toHtml(data), untitled(note.title));
    return;
  }
  const f = files[format];
  await download(f.build(data), `${safeFilename(note.title)}.${f.ext}`, f.mime);
}
