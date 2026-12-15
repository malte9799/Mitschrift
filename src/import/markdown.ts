import type { Note, StorageDump, Tag, TagColor } from '@/storage';
import type { StoredFile } from '@/storage/types';
import { frontmatterTags, parseFrontmatter } from './frontmatter';

/** Eine zu importierende Datei samt Pfad innerhalb des gewählten Ordners („Fach/Mathe.md“). */
export interface ImportFile {
  path: string;
  file: File;
}

export interface ImportSummary {
  notes: number;
  images: number;
  tags: number;
  /** Verweise `[[…]]`, deren Ziel nicht im Import liegt – sie bleiben als Text stehen. */
  unresolvedLinks: number;
  /** Dateien, die weder Notiz noch Bild sind (PDF, CSV …). */
  skipped: number;
}

const MD_EXT = /\.(md|markdown)$/i;
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const isHidden = (path: string) => path.split('/').some((p) => p.startsWith('.'));
/** Notion hängt an jeden Namen eine 32-stellige ID: „Mathe 1a2b…“. */
const NOTION_ID = /\s+[0-9a-f]{32}$/i;

const stemOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^./]+$/, '');
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const lower = (s: string) => s.toLowerCase();
const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const cleanName = (s: string) => s.replace(NOTION_ID, '').trim();

/** Obsidian-Hinweistypen auf die fünf Varianten von Mitschrift abbilden. */
const CALLOUT_MAP: Record<string, string> = {
  note: 'NOTE', info: 'NOTE', abstract: 'NOTE', summary: 'NOTE', tldr: 'NOTE', todo: 'NOTE', example: 'NOTE', quote: 'NOTE', cite: 'NOTE', question: 'NOTE', faq: 'NOTE', help: 'NOTE',
  tip: 'TIP', hint: 'TIP', success: 'TIP', check: 'TIP', done: 'TIP',
  important: 'IMPORTANT',
  warning: 'WARNING', attention: 'WARNING',
  caution: 'CAUTION', danger: 'CAUTION', failure: 'CAUTION', fail: 'CAUTION', missing: 'CAUTION', error: 'CAUTION', bug: 'CAUTION',
};

const TAG_COLORS: TagColor[] = ['teal', 'blue', 'green', 'orange', 'purple', 'pink', 'amber', 'red', 'graphite'];

interface Draft {
  id: string;
  path: string;
  file: File;
  title: string;
  text: string;
  fm: ReturnType<typeof parseFrontmatter>['data'];
}

/** Bildet Dateien aus dem Ordner-Dialog auf Pfade ab; der gemeinsame oberste Ordner (Vault-Name) fällt weg. */
export function toImportFiles(list: File[]): ImportFile[] {
  const rel = list.map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));
  const roots = new Set(rel.map((r) => r.path.split('/')[0]));
  const strip = roots.size === 1 && rel.every((r) => r.path.includes('/'));
  return rel.map((r) => ({ file: r.file, path: strip ? r.path.slice(r.path.indexOf('/') + 1) : r.path })).filter((r) => !isHidden(r.path));
}

/** Zählt vorab, was importiert würde (für die Rückfrage). */
export function countImport(files: ImportFile[]) {
  return {
    notes: files.filter((f) => MD_EXT.test(f.path)).length,
    images: files.filter((f) => IMG_EXT.test(f.path)).length,
  };
}

/** Bereitet für `mergeAll` vor: Markdown-Dateien (auch ein Obsidian-Vault oder ein entpackter Notion-Export) → Notizen, Tags, Bilder. */
export async function buildImport(files: ImportFile[], existingTags: Tag[]): Promise<{ dump: StorageDump; summary: ImportSummary }> {
  const summary: ImportSummary = { notes: 0, images: 0, tags: 0, unresolvedLinks: 0, skipped: 0 };

  // ---- 1. Notizen lesen, Namen für Verweise sammeln ----
  const drafts: Draft[] = [];
  const images = new Map<string, ImportFile>();
  const imageByName = new Map<string, ImportFile>();
  for (const f of files) {
    if (MD_EXT.test(f.path)) {
      const { data, body } = parseFrontmatter(await f.file.text());
      const fmTitle = typeof data.title === 'string' ? data.title : '';
      drafts.push({ id: crypto.randomUUID(), path: f.path, file: f.file, title: fmTitle || cleanName(stemOf(f.path)), text: body, fm: data });
    } else if (IMG_EXT.test(f.path)) {
      images.set(lower(f.path), f);
      if (!imageByName.has(lower(f.path.slice(f.path.lastIndexOf('/') + 1)))) imageByName.set(lower(f.path.slice(f.path.lastIndexOf('/') + 1)), f);
    } else {
      summary.skipped++;
    }
  }

  const byPath = new Map<string, Draft>();
  const byName = new Map<string, Draft>();
  for (const d of drafts) {
    byPath.set(lower(d.path.replace(MD_EXT, '')), d);
    const stem = lower(stemOf(d.path));
    if (!byName.has(stem)) byName.set(stem, d);
    const clean = lower(cleanName(stemOf(d.path)));
    if (!byName.has(clean)) byName.set(clean, d);
  }

  const findNote = (target: string, fromDir: string): Draft | undefined => {
    const t = decode(target).replace(MD_EXT, '').replace(/^\.?\//, '');
    const rel = lower(resolvePath(fromDir, t));
    return byPath.get(rel) ?? byPath.get(lower(t)) ?? byName.get(lower(t.slice(t.lastIndexOf('/') + 1))) ?? byName.get(lower(cleanName(t.slice(t.lastIndexOf('/') + 1))));
  };

  // ---- 2. Bilder, die tatsächlich gebraucht werden ----
  const storedFiles = new Map<string, StoredFile>();
  const useImage = (f: ImportFile): string => {
    const key = lower(f.path);
    let stored = storedFiles.get(key);
    if (!stored) {
      stored = { id: crypto.randomUUID(), blob: f.file, name: f.file.name, mimeType: f.file.type || undefined, size: f.file.size };
      storedFiles.set(key, stored);
    }
    return `file:${stored.id}`;
  };
  const findImage = (target: string, fromDir: string) => {
    const t = decode(target).replace(/^\.?\//, '');
    return images.get(lower(resolvePath(fromDir, t))) ?? images.get(lower(t)) ?? imageByName.get(lower(t.slice(t.lastIndexOf('/') + 1)));
  };

  // ---- 3. Tags ----
  const tagByName = new Map<string, Tag>(existingTags.map((t) => [lower(t.name), t]));
  const newTags: Tag[] = [];
  const tagId = (name: string): string => {
    let tag = tagByName.get(lower(name));
    if (!tag) {
      tag = { id: crypto.randomUUID(), name, color: TAG_COLORS[(existingTags.length + newTags.length) % TAG_COLORS.length], createdAt: Date.now() + newTags.length };
      tagByName.set(lower(name), tag);
      newTags.push(tag);
    }
    return tag.id;
  };

  // ---- 4. Jede Notiz umwandeln ----
  const { markdownToHtml } = await import('@/editor/MarkdownClipboard');
  const { htmlToDoc } = await import('./htmlToDoc');

  const notes: Note[] = [];
  for (const d of drafts) {
    const dir = dirOf(d.path);
    const inlineTags = new Set<string>();
    const md = prepare(d, dir, { findNote, findImage, useImage, inlineTags, unresolved: () => summary.unresolvedLinks++ });

    const tagNames = new Set([...frontmatterTags(d.fm), ...inlineTags]);
    // Ordner ohne eigene Notiz („Fach/Mathe.md“ ohne „Fach.md“) werden zu einem Tag.
    const parent = dir ? byPath.get(lower(dir)) : undefined;
    if (dir && !parent) tagNames.add(dir.split('/').pop()!);

    const doc = htmlToDoc(markdownToHtml(md));
    const created = parseDate(d.fm.created ?? d.fm.date ?? d.fm['created-at'] ?? d.fm.created_at) ?? d.file.lastModified;
    notes.push({
      id: d.id,
      title: d.title,
      content: doc.content?.length ? JSON.stringify(doc) : '',
      folder: null,
      parentId: parent && parent.id !== d.id ? parent.id : null,
      tags: [...tagNames].map(tagId),
      starred: false,
      createdAt: Math.min(created, d.file.lastModified),
      updatedAt: d.file.lastModified,
    });
  }

  summary.notes = notes.length;
  summary.images = storedFiles.size;
  summary.tags = newTags.length;
  return { dump: { notes, tags: newTags, snippets: [], files: [...storedFiles.values()] }, summary };
}

interface PrepareCtx {
  findNote: (target: string, fromDir: string) => Draft | undefined;
  findImage: (target: string, fromDir: string) => ImportFile | undefined;
  useImage: (f: ImportFile) => string;
  inlineTags: Set<string>;
  unresolved: () => void;
}

/** Wandelt Obsidian-/Notion-Eigenheiten in Markdown um, das der Editor versteht. */
function prepare(d: Draft, dir: string, ctx: PrepareCtx): string {
  const out: string[] = [];
  let fence: string | null = null;
  let first = true;
  for (let line of d.text.replace(/\r\n?/g, '\n').split('\n')) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      out.push(line);
      continue;
    }
    if (fence) {
      out.push(line);
      continue;
    }

    // Erste Überschrift = Titel der Notiz: nicht doppelt anzeigen.
    if (first && line.trim()) {
      first = false;
      const h = /^#\s+(.*?)\s*#*$/.exec(line);
      if (h && lower(cleanName(h[1])) === lower(d.title)) continue;
    }

    line = line
      .replace(/%%.*?%%/g, '')
      .replace(/\s\^[\w-]+$/, '')
      .replace(/==([^=\n]+)==/g, '$1');

    // Obsidian-Hinweise: `> [!tip]+ Titel` → `> [!TIP]` + fetter Titel.
    line = line.replace(/^(\s*>\s*)\[!(\w+)\][+-]?\s*(.*)$/, (_m, pre: string, type: string, title: string) => {
      const variant = CALLOUT_MAP[lower(type)] ?? 'NOTE';
      const bar = pre.trimEnd();
      // Leerzeilen innerhalb des Zitats, damit Titel und Text eigene Absätze werden.
      return `${pre}[!${variant}]${title.trim() ? `\n${bar}\n${bar} **${title.trim()}**\n${bar}` : ''}`;
    });

    // Einbettungen und Verweise im Obsidian-Stil.
    line = line.replace(/!\[\[([^\]|#]+?)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_m, target: string, size?: string) => {
      const img = ctx.findImage(target.trim(), dir);
      if (img) return `![${size && !/^\d+(x\d+)?$/.test(size) ? size : ''}](${ctx.useImage(img)})`;
      const note = ctx.findNote(target.trim(), dir);
      if (note) return `[${note.title}](/n/${note.id})`;
      ctx.unresolved();
      return target.trim();
    });
    line = line.replace(/\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g, (_m, target: string, heading?: string, alias?: string) => {
      const label = (alias || heading || target).trim();
      if (!target.trim()) return label; // [[#Überschrift]] – Verweis innerhalb der Notiz
      const note = ctx.findNote(target.trim(), dir);
      if (note) return `[${alias?.trim() || target.trim()}](/n/${note.id})`;
      ctx.unresolved();
      return label;
    });

    // Normale Markdown-Verweise auf lokale Dateien: Bilder und andere Notizen (so exportiert Notion).
    line = line.replace(/(!?)\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(\s+"[^"]*")?\)/g, (whole, bang: string, text: string, raw: string) => {
      const target = raw.replace(/^<|>$/g, '');
      if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(target)) return whole;
      if (bang) {
        const img = ctx.findImage(target, dir);
        return img ? `![${text}](${ctx.useImage(img)})` : whole;
      }
      const note = MD_EXT.test(decode(target).split('#')[0]) ? ctx.findNote(decode(target).split('#')[0], dir) : undefined;
      if (note) return `[${text || note.title}](/n/${note.id})`;
      return whole;
    });

    // Zeilen, die nur aus Tags bestehen (`#mathe #klausur`), werden zu echten Tags.
    if (/^\s*(#[\p{L}\p{N}_/-]+\s*)+$/u.test(line)) {
      for (const t of line.match(/#[\p{L}\p{N}_/-]+/gu) ?? []) ctx.inlineTags.add(t.slice(1));
      continue;
    }
    for (const t of line.matchAll(/(?<=^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu)) {
      if (!/^\s*#{1,6}\s/.test(line)) ctx.inlineTags.add(t[1]);
    }
    out.push(line);
  }
  return out.join('\n');
}

/** Löst `../Bild.png` und `./x` relativ zu `fromDir` auf. */
function resolvePath(fromDir: string, target: string): string {
  const parts = fromDir ? fromDir.split('/') : [];
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function parseDate(v: string | string[] | undefined): number | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
