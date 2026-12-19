import type { Note, PropertyDef, PropValue, StorageDump, Tag, TagColor } from '@/storage';
import type { SelectOption } from '@/blocks/collection/model';
import type { StoredFile } from '@/storage/types';
import { cleanFolderName } from '@/app/folders';
import { frontmatterTags, parseFrontmatter } from './frontmatter';

/**
 * Eine zu importierende Datei samt Pfad innerhalb des gewählten Ordners („Fach/Mathe.md“).
 * Der Inhalt wird erst bei `load()` gelesen – so lässt sich ein Vault mit zigtausend Dateien Stück für Stück einlesen.
 */
export interface ImportFile {
  path: string;
  name: string;
  load(): Promise<File>;
}

/** Ziel eines Verweises: Notiz-ID und Titel, auch für Dateien, die erst in einem späteren Schub eingelesen werden. */
export interface LinkTarget {
  id: string;
  path: string;
  title: string;
}

/** Namensverzeichnis aller Dateien eines Imports; macht Verweise über Schub-Grenzen hinweg auflösbar. */
export interface LinkIndex {
  byFile: Map<string, LinkTarget>;
  byPath: Map<string, LinkTarget>;
  byName: Map<string, LinkTarget>;
  images: Map<string, ImportFile>;
  imageByName: Map<string, ImportFile>;
  imageIds: Map<string, string>;
}

export interface BuildOptions {
  /** Verzeichnis über alle Dateien des Imports (sonst aus `files` gebaut). */
  index?: LinkIndex;
  /** Bereits gespeicherte Bild-IDs: nicht noch einmal lesen und mitschicken. */
  knownImages?: Set<string>;
}

export interface ImportSummary {
  notes: number;
  images: number;
  tags: number;
  /** Neue Eigenschaften, die aus dem Frontmatter entstanden sind. */
  properties: number;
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

interface Draft extends LinkTarget {
  file: File;
  text: string;
  fm: ReturnType<typeof parseFrontmatter>['data'];
  /** Frontmatter mit den Schlüsseln, wie sie in der Datei stehen (für Eigenschaften). */
  rawFm: ReturnType<typeof parseFrontmatter>['raw'];
}

/** Bildet Dateien aus dem Ordner-Dialog auf Pfade ab; der gemeinsame oberste Ordner (Vault-Name) fällt weg. */
export function toImportFiles(list: File[]): ImportFile[] {
  const rel = list.map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));
  const roots = new Set(rel.map((r) => r.path.split('/')[0]));
  const strip = roots.size === 1 && rel.every((r) => r.path.includes('/'));
  return rel
    .map((r) => ({ path: strip ? r.path.slice(r.path.indexOf('/') + 1) : r.path, name: r.file.name, load: async () => r.file }))
    .filter((r) => !isHidden(r.path));
}

/** Verzeichnis für Verweise; `idFor`/`imageIdFor` bestimmen die IDs (zufällig oder aus dem Pfad abgeleitet). */
export function createLinkIndex(files: ImportFile[], idFor: (path: string) => string = () => crypto.randomUUID(), imageIdFor: (path: string) => string = () => crypto.randomUUID()): LinkIndex {
  const index: LinkIndex = { byFile: new Map(), byPath: new Map(), byName: new Map(), images: new Map(), imageByName: new Map(), imageIds: new Map() };
  for (const f of files) {
    if (MD_EXT.test(f.path)) addTarget(index, f.path, idFor(f.path));
    else if (IMG_EXT.test(f.path)) {
      const key = lower(f.path);
      index.images.set(key, f);
      index.imageIds.set(key, imageIdFor(f.path));
      const name = lower(f.path.slice(f.path.lastIndexOf('/') + 1));
      if (!index.imageByName.has(name)) index.imageByName.set(name, f);
    }
  }
  return index;
}

function addTarget(index: LinkIndex, path: string, id: string): LinkTarget {
  const target: LinkTarget = { id, path, title: cleanName(stemOf(path)) };
  index.byFile.set(path, target);
  index.byPath.set(lower(path.replace(MD_EXT, '')), target);
  const stem = lower(stemOf(path));
  if (!index.byName.has(stem)) index.byName.set(stem, target);
  const clean = lower(cleanName(stemOf(path)));
  if (!index.byName.has(clean)) index.byName.set(clean, target);
  return target;
}

/** Zählt vorab, was importiert würde (für die Rückfrage). */
export function countImport(files: ImportFile[]) {
  return {
    notes: files.filter((f) => MD_EXT.test(f.path)).length,
    images: files.filter((f) => IMG_EXT.test(f.path)).length,
  };
}

/** Bereitet für `mergeAll` vor: Markdown-Dateien (auch ein Obsidian-Vault oder ein entpackter Notion-Export) → Notizen, Tags, Bilder. */
export async function buildImport(
  files: ImportFile[],
  existingTags: Tag[],
  existingProps: PropertyDef[] = [],
  options: BuildOptions = {},
): Promise<{ dump: StorageDump; summary: ImportSummary }> {
  const summary: ImportSummary = { notes: 0, images: 0, tags: 0, properties: 0, unresolvedLinks: 0, skipped: 0 };
  const index = options.index ?? createLinkIndex(files);

  // ---- 1. Notizen lesen (in kleinen Gruppen gleichzeitig) ----
  const drafts: Draft[] = [];
  const mdFiles = files.filter((f) => MD_EXT.test(f.path));
  summary.skipped = files.filter((f) => !MD_EXT.test(f.path) && !IMG_EXT.test(f.path)).length;
  for (let i = 0; i < mdFiles.length; i += 16) {
    const read = await Promise.all(
      mdFiles.slice(i, i + 16).map(async (f) => {
        try {
          const file = await f.load();
          return { f, file, text: await file.text() };
        } catch (err) {
          console.warn(`Mitschrift: ${f.path} konnte nicht gelesen werden`, err);
          return null;
        }
      }),
    );
    for (const r of read) {
      if (!r) {
        summary.skipped++;
        continue;
      }
      const { data, raw, body } = parseFrontmatter(r.text);
      const target = index.byFile.get(r.f.path) ?? addTarget(index, r.f.path, crypto.randomUUID());
      const fmTitle = typeof data.title === 'string' ? data.title : '';
      target.title = fmTitle || cleanName(stemOf(r.f.path));
      drafts.push({ ...target, file: r.file, text: body, fm: data, rawFm: raw });
    }
  }

  const findNote = (target: string, fromDir: string): LinkTarget | undefined => {
    const t = decode(target).replace(MD_EXT, '').replace(/^\.?\//, '');
    const rel = lower(resolvePath(fromDir, t));
    return (
      index.byPath.get(rel) ??
      index.byPath.get(lower(t)) ??
      index.byName.get(lower(t.slice(t.lastIndexOf('/') + 1))) ??
      index.byName.get(lower(cleanName(t.slice(t.lastIndexOf('/') + 1))))
    );
  };

  // ---- 2. Bilder, die tatsächlich gebraucht werden ----
  const usedImages = new Map<string, { id: string; file: ImportFile }>();
  const useImage = (f: ImportFile): string => {
    const key = lower(f.path);
    let used = usedImages.get(key);
    if (!used) {
      used = { id: index.imageIds.get(key) ?? crypto.randomUUID(), file: f };
      usedImages.set(key, used);
    }
    return `file:${used.id}`;
  };
  const findImage = (target: string, fromDir: string) => {
    const t = decode(target).replace(/^\.?\//, '');
    return index.images.get(lower(resolvePath(fromDir, t))) ?? index.images.get(lower(t)) ?? index.imageByName.get(lower(t.slice(t.lastIndexOf('/') + 1)));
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

  // ---- 3b. Eigenschaften aus dem Frontmatter ----
  const { newDefs, propValues } = frontmatterProperties(drafts, existingProps);
  summary.properties = newDefs.length;

  // ---- 4. Jede Notiz umwandeln ----
  const { markdownToHtml } = await import('@/editor/MarkdownClipboard');
  const { htmlToDoc } = await import('./htmlToDoc');

  const notes: Note[] = [];
  for (const d of drafts) {
    const dir = dirOf(d.path);
    const inlineTags = new Set<string>();
    const md = prepare(d, dir, { findNote, findImage, useImage, inlineTags, unresolved: () => summary.unresolvedLinks++ });

    const tagNames = new Set([...frontmatterTags(d.fm), ...inlineTags]);
    const parent = dir ? index.byPath.get(lower(dir)) : undefined;

    const parentId = parent && parent.id !== d.id ? parent.id : null;

    const doc = htmlToDoc(markdownToHtml(md));
    const created = parseDate(d.fm.created ?? d.fm.date ?? d.fm['created-at'] ?? d.fm.created_at) ?? d.file.lastModified;
    notes.push({
      id: d.id,
      title: d.title,
      content: doc.content?.length ? JSON.stringify(doc) : '',
      // Ordner mit gleichnamiger Notiz („Fach.md“ neben „Fach/“) → Unterseiten, alle anderen bleiben Ordner.
      folder: dir && !parentId ? dir.split('/').map((d) => cleanFolderName(cleanName(d))).filter(Boolean).join('/') || null : null,
      parentId,
      tags: [...tagNames].map(tagId),
      ...(propValues.get(d.id) ? { props: propValues.get(d.id) } : {}),
      starred: false,
      createdAt: Math.min(created, d.file.lastModified),
      updatedAt: d.file.lastModified,
    });
  }

  // Bilder erst jetzt lesen – nur die, die eine Notiz wirklich einbindet und die noch nicht gespeichert sind.
  const storedFiles: StoredFile[] = [];
  for (const { id, file } of usedImages.values()) {
    if (options.knownImages?.has(id)) continue;
    try {
      const blob = await file.load();
      storedFiles.push({ id, blob, name: blob.name, mimeType: blob.type || undefined, size: blob.size });
      options.knownImages?.add(id);
    } catch (err) {
      console.warn(`Mitschrift: Bild ${file.path} konnte nicht gelesen werden`, err);
    }
  }

  summary.notes = notes.length;
  summary.images = storedFiles.length;
  summary.tags = newTags.length;
  return { dump: { notes, tags: newTags, snippets: [], files: storedFiles, properties: newDefs }, summary };
}

interface PrepareCtx {
  findNote: (target: string, fromDir: string) => LinkTarget | undefined;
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

/** Frontmatter-Schlüssel, die schon eine feste Bedeutung haben und keine Eigenschaft werden. */
const RESERVED_KEYS = new Set([
  'title', 'tags', 'tag', 'created', 'date', 'created-at', 'created_at', 'updated', 'modified', 'updated-at', 'updated_at', 'aliases', 'alias',
  'cssclass', 'cssclasses', 'publish', 'permalink', 'mitschrift-id', 'parent', 'source', 'banner', 'cover',
]);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/;
const optionColors: TagColor[] = ['blue', 'green', 'amber', 'purple', 'red', 'teal', 'pink', 'orange', 'graphite'];

/**
 * Macht aus den übrigen Frontmatter-Schlüsseln Eigenschaften. Der Typ ergibt sich aus allen Werten eines Schlüssels:
 * Listen → Mehrfachauswahl, true/false → Checkbox, Zahlen → Nummer, Datum → Datum, Links → URL, sonst Text.
 */
function frontmatterProperties(drafts: Draft[], existing: PropertyDef[]) {
  const byKey = new Map<string, { name: string; values: { id: string; value: string | string[] }[] }>();
  for (const d of drafts) {
    for (const [name, value] of Object.entries(d.rawFm)) {
      if (RESERVED_KEYS.has(lower(name))) continue;
      if (Array.isArray(value) ? value.length === 0 : !value.trim()) continue;
      const entry = byKey.get(lower(name)) ?? { name, values: [] };
      entry.values.push({ id: d.id, value });
      byKey.set(lower(name), entry);
    }
  }

  const propDefs: PropertyDef[] = [...existing];
  const newDefs: PropertyDef[] = [];
  const propValues = new Map<string, Record<string, PropValue>>();

  for (const [key, { name, values }] of byKey) {
    let def = propDefs.find((p) => lower(p.name.trim()) === key);
    if (!def) {
      const scalars = values.filter((v): v is { id: string; value: string } => typeof v.value === 'string').map((v) => v.value.trim());
      const anyList = values.some((v) => Array.isArray(v.value));
      let type: PropertyDef['type'] = 'text';
      if (anyList) type = 'multiselect';
      else if (scalars.every((v) => /^(true|false)$/i.test(v))) type = 'checkbox';
      else if (scalars.every((v) => /^-?\d+([.,]\d+)?$/.test(v))) type = 'number';
      else if (scalars.every((v) => ISO_DAY.test(v))) type = 'date';
      else if (scalars.every((v) => /^https?:\/\//i.test(v))) type = 'url';
      def = { id: crypto.randomUUID().slice(0, 8), name, type };
      if (type === 'multiselect') {
        const labels = [...new Set(values.flatMap((v) => (Array.isArray(v.value) ? v.value : [v.value])).map((l) => l.trim()).filter(Boolean))];
        def.options = labels.map((label, i): SelectOption => ({ id: crypto.randomUUID().slice(0, 8), label, color: optionColors[i % optionColors.length] }));
      }
      propDefs.push(def);
      newDefs.push(def);
    }
    for (const { id, value } of values) {
      const parsed = toPropValue(def, value);
      if (parsed === undefined) continue;
      propValues.set(id, { ...(propValues.get(id) ?? {}), [def.id]: parsed });
    }
  }
  return { newDefs, propValues };
}

/** Frontmatter-Wert → Wert für den Feldtyp; `undefined`, wenn er nicht passt. */
function toPropValue(def: PropertyDef, value: string | string[]): PropValue | undefined {
  const list = Array.isArray(value) ? value : [value];
  const text = list.join(', ').trim();
  switch (def.type) {
    case 'checkbox':
      return /^(true|ja|yes|1|x)$/i.test(text);
    case 'number': {
      const n = Number(text.replace(',', '.'));
      return Number.isFinite(n) ? n : undefined;
    }
    case 'date':
      return ISO_DAY.test(text) ? text.slice(0, 10) : undefined;
    case 'select':
    case 'multiselect': {
      const ids = list
        .map((l) => def.options?.find((o) => lower(o.label) === lower(l.trim()))?.id)
        .filter((i): i is string => !!i);
      if (!ids.length) return undefined;
      return def.type === 'select' ? ids[0] : ids;
    }
    case 'relation':
    case 'formula':
    case 'rollup':
      return undefined;
    default:
      return text || undefined;
  }
}
