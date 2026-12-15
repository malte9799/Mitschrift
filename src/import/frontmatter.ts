export interface Frontmatter {
  /** Schlüssel in Kleinbuchstaben. */
  data: Record<string, string | string[]>;
  /** Dieselben Werte unter den Schlüsseln, wie sie in der Datei stehen. */
  raw: Record<string, string | string[]>;
  /** Der Text nach dem Frontmatter. */
  body: string;
}

const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2');

/**
 * Liest das YAML-Frontmatter am Anfang einer Markdown-Datei (Obsidian, Jekyll, Hugo …).
 * Verstanden wird nur, was in Notizen üblich ist: `key: wert`, `key: [a, b]` und Listen mit `- a` darunter.
 */
export function parseFrontmatter(text: string): Frontmatter {
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { data: {}, raw: {}, body: text };
  const data: Record<string, string | string[]> = {};
  const raw: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  const rawKeys = new Map<string, string>();
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line) ?? (listKey ? /^-\s+(.*)$/.exec(line) : null);
    if (item && listKey) {
      const list = data[listKey];
      if (Array.isArray(list)) list.push(unquote(item[1]));
      continue;
    }
    const kv = /^([\p{L}\p{N}_][\p{L}\p{N}_ -]*?)\s*:\s*(.*)$/u.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    rawKeys.set(key, kv[1]);
    const raw = kv[2].trim();
    listKey = null;
    if (!raw) {
      data[key] = [];
      listKey = key;
    } else if (raw.startsWith('[') && raw.endsWith(']')) {
      data[key] = raw
        .slice(1, -1)
        .split(',')
        .map(unquote)
        .filter(Boolean);
    } else {
      data[key] = unquote(raw);
    }
  }
  for (const [k, v] of Object.entries(data)) raw[rawKeys.get(k) ?? k] = v;
  return { data, raw, body: text.slice(m[0].length) };
}

/** Tag-Namen aus dem Frontmatter (`tags:`/`tag:`, als Liste oder durch Komma/Leerzeichen getrennt), ohne `#`. */
export function frontmatterTags(data: Frontmatter['data']): string[] {
  const raw = data.tags ?? data.tag;
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : raw.split(/[,\s]+/);
  return list.map((t) => t.replace(/^#/, '').trim()).filter(Boolean);
}
