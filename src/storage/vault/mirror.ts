import { toMarkdown } from '@/export/text';
import { cellText } from '@/blocks/collection/model';
import type { Note, PropertyDef, Tag } from '../types';

/**
 * Lesbarer Markdown-Spiegel einer Notiz: Frontmatter + Inhalt über den vorhandenen Markdown-Export.
 * Er dient zum Lesen und Durchsuchen in anderen Programmen (Finder, Obsidian, Editor) und wird
 * nie zurückgelesen – maßgeblich ist immer die `.mitschrift.json` in `.mitschrift/notizen/`.
 */
export async function buildMirror(
  note: Note,
  ctx: { tags: Tag[]; files: { id: string; path: string }[]; properties?: PropertyDef[]; sourceName: string },
): Promise<string> {
  const doc = note.content ? JSON.parse(note.content) : { type: 'doc', content: [] };
  const tagNames = note.tags.map((id) => ctx.tags.find((t) => t.id === id)?.name).filter((n): n is string => !!n);
  // Lokale Bilder (`file:<id>`) zeigen im Spiegel auf die Datei in „Anhänge/“.
  const images = new Map(ctx.files.map((f) => [`file:${f.id}`, { url: f.path.split('/').map(encodeURIComponent).join('/'), width: 0, height: 0 }]));
  const body = toMarkdown({ title: note.title, tags: tagNames, doc, assets: { images, mermaid: new Map(), math: new Map() } });

  const q = (s: string) => JSON.stringify(s); // JSON-Strings sind gültiges YAML
  // Eigenschaften unter ihrem Namen – so lesen Obsidian & Co. sie als Frontmatter.
  const reserved = new Set(['title', 'mitschrift-id', 'tags', 'created', 'updated', 'parent', 'source']);
  const propLines: string[] = [];
  for (const def of ctx.properties ?? []) {
    const value = note.props?.[def.id];
    if (value === undefined || value === null || value === '' || def.type === 'formula' || def.type === 'rollup' || def.type === 'relation') continue;
    const key = def.name.trim().replace(/[:#\n]+/g, ' ').trim();
    if (!key || reserved.has(key.toLowerCase())) continue;
    const text = cellText(def, value);
    if (!text && typeof value !== 'boolean') continue;
    const yaml = Array.isArray(value) ? `[${text.split(', ').map(q).join(', ')}]` : typeof value === 'number' ? String(value) : typeof value === 'boolean' ? String(value) : def.type === 'date' ? text : q(text);
    propLines.push(`${q(key)}: ${yaml}`);
  }

  const front = [
    '---',
    `title: ${q(note.title)}`,
    `mitschrift-id: ${q(note.id)}`,
    tagNames.length ? `tags: [${tagNames.map(q).join(', ')}]` : 'tags: []',
    `created: ${new Date(note.createdAt).toISOString()}`,
    `updated: ${new Date(note.updatedAt).toISOString()}`,
    ...(note.parentId ? [`parent: ${q(note.parentId)}`] : []),
    ...propLines,
    `source: ${q(ctx.sourceName)}`,
    '---',
    '',
    `<!-- Automatisch erzeugt aus „${ctx.sourceName}“. Änderungen an dieser Datei übernimmt Mitschrift nicht. -->`,
    '',
  ].join('\n');
  return front + body;
}
