import type { FolderAdapter } from '@/storage/vault/folderAdapter';
import type { VaultFs } from '@/storage/vault/fs';
import { pathId } from '@/storage/vault/pathId';
import { emitExternalChange } from '@/storage/changes';
import { buildImport, createLinkIndex, type ImportFile } from './markdown';
import { setVaultImportProgress } from './vaultProgress';

/**
 * Beim Öffnen eines Ordners: Markdown-Dateien, die Mitschrift noch nicht kennt (Obsidian-Vault, Notizen-Ordner …),
 * werden als Notizen übernommen. Die Originale bleiben unberührt.
 *
 * - Läuft im Hintergrund in kleinen Schüben und gibt dazwischen dem Browser Luft – die App bleibt bedienbar,
 *   die Notizen erscheinen nach und nach.
 * - IDs stammen aus dem Pfad: ein abgebrochener Import macht beim nächsten Öffnen einfach weiter, ohne Doppelte.
 * - Bereits übernommene Pfade stehen in `.mitschrift/import.json`; was dort steht, kommt nicht wieder
 *   (auch nicht, wenn die Notiz inzwischen gelöscht wurde).
 */

const MD_EXT = /\.(md|markdown)$/i;
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
/** Ordner, die nie Notizen enthalten: eigene Anhänge, Abhängigkeiten. Ordner mit Punkt (.obsidian, .trash, .git) fallen ohnehin weg. */
const SKIP_ROOT_DIRS = new Set(['Anhänge', 'node_modules']);
/** So viele Notizen pro Schub – klein genug, dass der Hauptthread nie lange am Stück beschäftigt ist. */
const CHUNK = 40;
/** So selten melden sich Ansichten während des Imports – jedes Mal lädt die Notizliste komplett neu (bei 20.000 Notizen teuer). Am Ende kommt ohnehin ein Update. */
const NOTIFY_EVERY = 30_000;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp' };

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Alle Markdown- und Bilddateien unterhalb des Ordners (relative Pfade). */
async function walk(fs: VaultFs, onFound: (count: number) => void): Promise<string[]> {
  const found: string[] = [];
  const stack = [''];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.list(dir);
    } catch (err) {
      console.warn(`Mitschrift: ${dir || 'Ordner'} konnte nicht gelesen werden`, err);
      continue;
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.kind === 'directory') {
        if (!dir && SKIP_ROOT_DIRS.has(e.name)) continue;
        stack.push(path);
      } else if (MD_EXT.test(e.name) || IMG_EXT.test(e.name)) {
        found.push(path);
      }
    }
    onFound(found.length);
    await tick();
  }
  return found;
}

function importFile(fs: VaultFs, path: string): ImportFile {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return {
    path,
    name,
    async load() {
      const read = await fs.read(path);
      if (!read) throw new Error(`${path} fehlt`);
      if (read.blob instanceof File) return read.blob;
      const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
      return new File([read.blob], name, { lastModified: read.lastModified, type: read.blob.type || MIME[ext] || '' });
    },
  };
}

/** Übernimmt neue Markdown-Dateien des Ordners. Fehler stoppen nur den Import, nie die App. */
export async function importVaultMarkdown(fs: VaultFs, adapter: FolderAdapter): Promise<void> {
  try {
    setVaultImportProgress({ phase: 'scan', done: 0, total: 0 });
    const all = await walk(fs, (count) => setVaultImportProgress({ phase: 'scan', done: count, total: 0 }));

    const mirrors = adapter.mirrorNames();
    const todo = all.filter((p) => MD_EXT.test(p) && !adapter.importedPaths.has(p) && !(!p.includes('/') && mirrors.has(p.toLowerCase())));
    if (!todo.length) return;
    todo.sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));

    // Verweise sollen auch auf Dateien zeigen, die erst in einem späteren Schub (oder früher) übernommen werden.
    const linkable = all.filter((p) => !(MD_EXT.test(p) && !p.includes('/') && mirrors.has(p.toLowerCase())));
    const index = createLinkIndex(linkable.map((p) => importFile(fs, p)), (p) => pathId('note', p), (p) => pathId('file', p));
    const knownImages = new Set(adapter.fileIds());

    adapter.holdScan(true);
    let done = 0;
    let lastNotify = Date.now();
    let lastSave = 0;
    let newTags = false;
    let newProps = false;
    const touched: string[] = [];
    setVaultImportProgress({ phase: 'import', done, total: todo.length });
    try {
      for (let i = 0; i < todo.length; i += CHUNK) {
        const slice = todo.slice(i, i + CHUNK);
        await adapter.markImported(slice, false);
        const [tags, props] = await Promise.all([adapter.listTags(), adapter.listProperties()]);
        const { dump, summary } = await buildImport(slice.map((p) => index.byFile.get(p) && importFile(fs, p)).filter((f): f is ImportFile => !!f), tags, props, { index, knownImages });
        await adapter.mergeAll(dump);
        newTags ||= summary.tags > 0;
        newProps ||= summary.properties > 0;
        touched.push(...dump.notes.map((n) => n.id));
        done += slice.length;
        setVaultImportProgress({ phase: 'import', done, total: todo.length });
        // Die Merkliste gelegentlich sichern (sie wächst mit dem Vault), die Ansichten höchstens alle paar Sekunden neu laden.
        if (done - lastSave >= 2000) {
          lastSave = done;
          await adapter.markImported([], true);
        }
        if (Date.now() - lastNotify > NOTIFY_EVERY) {
          lastNotify = Date.now();
          emitExternalChange({ notes: touched.splice(0), tags: newTags, snippets: false, terms: false, events: false, properties: newProps });
          newTags = newProps = false;
        }
        await tick();
      }
    } finally {
      await adapter.markImported([], true).catch((err) => console.warn('Mitschrift: Import-Liste konnte nicht gespeichert werden', err));
      adapter.holdScan(false);
      emitExternalChange({ notes: touched.splice(0), tags: newTags, snippets: false, terms: false, events: false, properties: newProps });
    }
  } catch (err) {
    console.error('Mitschrift: Import der Markdown-Dateien fehlgeschlagen', err);
  } finally {
    setVaultImportProgress(null);
  }
}
