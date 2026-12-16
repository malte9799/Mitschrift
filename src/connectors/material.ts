/**
 * Alles, was in einer Notiz steckt, als Grundlage für die KI: der Text und die angehängten Dateien.
 * Office-Dateien und Textdateien werden zu Text, PDFs und Bilder gehen als Datei mit.
 */
import { storage } from '@/storage';
import { blocksToMarkdown } from '@/export/text';
import { nodeImages, walk, type PMNode } from '@/export/model';
import { parseDocx, parsePptx, parseXlsx } from '@/files/office';

export interface AiFile {
  name: string;
  mime: string;
  /** Base64 ohne Zeilenumbrüche. */
  data: string;
}

export interface Material {
  text: string;
  files: AiFile[];
  /** Anhänge, die nicht mitgehen (Format oder Größe) – wird angezeigt. */
  skipped: string[];
}

const IMAGE = /^image\/(png|jpeg|gif|webp)$/;
const MAX_IMAGE = 5 * 1024 * 1024;
/** Die Dienste nehmen rund 32 MB je Anfrage an; Base64 kostet ein Drittel dazu. */
const MAX_FILES = 20 * 1024 * 1024;
const MAX_TEXT = 200_000;

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Text aus Dateien, die kein Dienst direkt lesen kann; `null`: kein bekanntes Textformat. */
async function fileText(blob: Blob, name: string, mime: string): Promise<string | null> {
  if (/\.docx$/i.test(name)) return (await parseDocx(blob)).map((b) => b.text.replace(/\u0000/g, ' | ')).join('\n');
  if (/\.pptx$/i.test(name)) return (await parsePptx(blob)).map((s) => `Folie ${s.n}:\n${s.lines.join('\n')}`).join('\n\n');
  if (/\.xls[xm]$/i.test(name)) return (await parseXlsx(blob)).map((s) => `${s.name}:\n${s.rows.map((r) => r.join(' | ')).join('\n')}`).join('\n\n');
  if (mime.startsWith('text/') || /\.(txt|md|markdown|csv|json|ya?ml|tex)$/i.test(name)) return blob.text();
  return null;
}

export async function noteMaterial(doc: PMNode): Promise<Material> {
  const wanted: { id: string; name: string; mime: string }[] = [];
  walk(doc, (n) => {
    if (n.type === 'attachment' && typeof n.attrs?.fileId === 'string') {
      wanted.push({ id: n.attrs.fileId, name: String(n.attrs.name ?? 'Datei'), mime: String(n.attrs.mimeType ?? '') });
      return;
    }
    for (const { src } of nodeImages(n)) if (src.startsWith('file:')) wanted.push({ id: src.slice(5), name: 'Bild', mime: '' });
  });

  let text = blocksToMarkdown(doc.content ?? []);
  const files: AiFile[] = [];
  const skipped: string[] = [];
  let bytes = 0;
  for (const w of new Map(wanted.map((x) => [x.id, x])).values()) {
    try {
      const blob = await storage.getFile(w.id);
      if (!blob) continue;
      const mime = w.mime || blob.type;
      const extracted = await fileText(blob, w.name, mime);
      if (extracted !== null) {
        text += `\n\n<anhang name=${JSON.stringify(w.name)}>\n${extracted}\n</anhang>`;
        continue;
      }
      const image = IMAGE.test(mime);
      if ((!image && mime !== 'application/pdf') || (image && blob.size > MAX_IMAGE) || bytes + blob.size > MAX_FILES) {
        skipped.push(w.name);
        continue;
      }
      bytes += blob.size;
      files.push({ name: w.name, mime, data: await base64(blob) });
    } catch {
      skipped.push(w.name);
    }
  }
  if (text.length > MAX_TEXT) throw new Error('Das Material ist zu lang für eine Anfrage. Teile die Notiz auf.');
  return { text, files, skipped };
}
