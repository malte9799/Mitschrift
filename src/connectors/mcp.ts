/**
 * Werkzeuge für KI-Agenten (Model Context Protocol). Das Rust-Backend nimmt die Anfragen an
 * und reicht sie hierher – so lesen und schreiben Agenten über denselben Speicher wie die App.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { storage, type Note, type Tag } from '@/storage';
import { createNote, createTag, tagColors } from '@/app/actions';
import { version } from '../../package.json';
import { getConfig, setConfig } from './config';
import { sharedIds, visibleNotes, withShared } from './scope';
import { currentVaultKey } from './vaultKey';
import { isInkContent } from '@/blocks/ink/model';
import { appendNodes, markdownNodes, noteBlocks, noteMarkdown, replaceBlocks } from './notes';
import { planReplacement } from './replace';
import { presentationTools } from './presentationTools';
import { isPresentationContent } from '@/blocks/presentation/model';

export interface McpInfo {
  url: string;
  token: string;
  command: string;
}

export type Args = Record<string, unknown>;
export interface Tool {
  description: string;
  properties: Record<string, object>;
  required?: string[];
  write?: boolean;
  run: (args: Args) => Promise<unknown>;
}

const text = (args: Args, key: string) => {
  const v = args[key];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Angabe „${key}“ fehlt.`);
  return v;
};
const str = { type: 'string' };

/** Was der Agent sehen darf: Notizen der Freigabe (gelöschte nie) und alle Tags. */
async function scoped() {
  const [all, tags] = await Promise.all([storage.listNotes(), storage.listTags()]);
  const { mcpScope } = getConfig();
  return { notes: visibleNotes(all, tags, mcpScope, currentVaultKey()), tags, restricted: mcpScope.mode !== 'all' };
}

async function findNote(id: string): Promise<Note> {
  const { notes } = await scoped();
  const note = notes.some((n) => n.id === id) ? await storage.getNote(id) : undefined;
  if (!note) throw new Error('Diese Notiz gibt es nicht oder sie ist nicht freigegeben.');
  return note;
}

function summary(note: Note, tags: Tag[]) {
  return {
    id: note.id,
    title: note.title || 'Ohne Titel',
    tags: note.tags.map((id) => tags.find((t) => t.id === id)?.name).filter(Boolean),
    updated: new Date(note.updatedAt).toISOString(),
  };
}

/** Tag-Namen → IDs (fehlende Tags werden angelegt). */
async function tagIds(args: Args) {
  const all = await storage.listTags();
  const ids: string[] = [];
  for (const name of Array.isArray(args.tags) ? args.tags : []) {
    if (typeof name !== 'string' || !name.trim()) continue;
    const hit = all.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
    const tag = hit ?? (await createTag(name, tagColors[all.length % tagColors.length].value));
    if (!hit) all.push(tag);
    ids.push(tag.id);
  }
  return { ids, all };
}

async function parentOf(args: Args): Promise<string | null> {
  return typeof args.parent_id === 'string' && args.parent_id.trim() ? (await findNote(args.parent_id.trim())).id : null;
}

async function createAndShare(init: { title: string; content: string; tags: string[]; parentId: string | null }): Promise<Note> {
  const note = await createNote({ title: init.title, content: init.content, tags: init.tags, ...(init.parentId ? { parentId: init.parentId } : {}) });
  // Bei ausgewählten Dokumenten: Was der Agent selbst anlegt, darf er auch wieder lesen.
  const { mcpScope } = getConfig();
  if (mcpScope.mode === 'selected' && !init.parentId) {
    const vault = currentVaultKey();
    setConfig({ mcpScope: withShared(mcpScope, vault, [...sharedIds(mcpScope, vault), note.id]) });
  }
  return note;
}

const TOOLS: Record<string, Tool> = {
  search_notes: {
    description: 'Durchsucht Titel und Text der freigegebenen Notizen. Alle Wörter müssen vorkommen.',
    properties: { query: str },
    required: ['query'],
    async run(args) {
      const words = text(args, 'query').toLowerCase().split(/\s+/).filter(Boolean);
      const { notes, tags } = await scoped();
      const hits = [];
      for (const n of notes) {
        const body = noteMarkdown(n);
        const hay = `${n.title}\n${body}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) continue;
        const at = Math.max(0, body.toLowerCase().indexOf(words[0]) - 60);
        hits.push({ ...summary(n, tags), excerpt: body.slice(at, at + 200) });
        if (hits.length === 20) break;
      }
      return hits;
    },
  },
  list_notes: {
    description: 'Listet die freigegebenen Notizen, zuletzt geänderte zuerst, optional nur mit einem Tag.',
    properties: { tag: str, limit: { type: 'number' } },
    async run(args) {
      const { notes, tags } = await scoped();
      const wanted = typeof args.tag === 'string' ? args.tag.toLowerCase() : null;
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
      return notes
        .map((n) => summary(n, tags))
        .filter((n) => !wanted || n.tags.some((t) => t!.toLowerCase() === wanted))
        .slice(0, limit);
    },
  },
  read_note: {
    description: 'Liest eine Notiz als Markdown.',
    properties: { id: str },
    required: ['id'],
    async run(args) {
      const note = await findNote(text(args, 'id'));
      return { ...summary(note, await storage.listTags()), markdown: noteMarkdown(note) };
    },
  },
  list_tags: {
    description: 'Listet die Tags der freigegebenen Notizen.',
    properties: {},
    async run() {
      const { notes, tags, restricted } = await scoped();
      const used = new Set(notes.flatMap((n) => n.tags));
      return tags.filter((t) => !restricted || used.has(t.id)).map((t) => t.name);
    },
  },
  create_note: {
    description: 'Legt eine neue Notiz aus Markdown an, optional als Unterseite einer freigegebenen Notiz (parent_id).',
    properties: { title: str, markdown: str, tags: { type: 'array', items: str }, parent_id: str },
    required: ['title', 'markdown'],
    write: true,
    async run(args) {
      const { ids, all } = await tagIds(args);
      const parentId = await parentOf(args);
      const content = JSON.stringify({ type: 'doc', content: await markdownNodes(text(args, 'markdown')) });
      const note = await createAndShare({ title: text(args, 'title'), content, tags: ids, parentId });
      return summary(note, all);
    },
  },
  append_to_note: {
    description: 'Hängt Markdown ans Ende einer Textnotiz (nicht an Präsentationen – dafür update_presentation).',
    properties: { id: str, markdown: str },
    required: ['id', 'markdown'],
    write: true,
    async run(args) {
      const note = await findNote(text(args, 'id'));
      if (isPresentationContent(note.content)) throw new Error('Das ist eine Präsentation: Mit update_presentation Folien ändern (read_presentation zeigt den Aufbau).');
      if (isInkContent(note.content)) throw new Error('Handschrift-Notizen lassen sich nicht per Markdown erweitern.');
      await appendNodes(note, await markdownNodes(text(args, 'markdown')));
      return { ok: true };
    },
  },
  replace_in_note: {
    description:
      'Ersetzt eine Stelle in einer Textnotiz. old_text ist der Wortlaut aus read_note (Markdown) und muss genau einmal vorkommen; leerer new_text löscht ihn. Für neue Tabellenzeilen oder Listenpunkte eine benachbarte Zeile als old_text nehmen und in new_text mit der neuen wiederholen.',
    properties: { id: str, old_text: str, new_text: str },
    required: ['id', 'old_text', 'new_text'],
    write: true,
    async run(args) {
      const note = await findNote(text(args, 'id'));
      if (isPresentationContent(note.content)) throw new Error('Das ist eine Präsentation: Mit update_presentation Folien ändern (read_presentation zeigt den Aufbau).');
      if (isInkContent(note.content)) throw new Error('Handschrift-Notizen lassen sich nicht per Markdown ändern.');
      const oldText = text(args, 'old_text');
      if (typeof args.new_text !== 'string') throw new Error('Angabe „new_text“ fehlt.');
      const before = noteBlocks(note);
      const { from, to, nodes } = await planReplacement(before, oldText, args.new_text);
      await replaceBlocks(note, before, from, to, nodes);
      return { ok: true };
    },
  },
};

Object.assign(TOOLS, presentationTools({ text, findNote, tagIds, parentOf, create: createAndShare, summary }));

interface Rpc {
  id?: number | string | null;
  method?: string;
  params?: { name?: string; arguments?: Args; protocolVersion?: string };
}

/** Eine JSON-RPC-Nachricht beantworten; leerer Text = Benachrichtigung ohne Antwort. */
export async function handleMcp(body: string): Promise<string> {
  let msg: Rpc;
  try {
    msg = JSON.parse(body) as Rpc;
  } catch {
    return JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Kein gültiges JSON.' } });
  }
  if (msg.id === undefined || msg.id === null) return '';
  const ok = (result: unknown) => JSON.stringify({ jsonrpc: '2.0', id: msg.id, result });
  const write = getConfig().mcpWrite;
  const available = Object.entries(TOOLS).filter(([, t]) => write || !t.write);

  switch (msg.method) {
    case 'initialize':
      return ok({
        protocolVersion: msg.params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'mitschrift', version },
        instructions:
          getConfig().mcpScope.mode === 'all'
            ? 'Mitschrift: Notizen des offenen Vaults.'
            : 'Mitschrift: Du siehst nur die Notizen, die in Mitschrift unter „Verbinden“ freigegeben sind (mit Unterseiten). Andere Notizen gibt es für dich nicht.',
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: available.map(([name, t]) => ({
          name,
          description: t.description,
          inputSchema: { type: 'object', properties: t.properties, required: t.required ?? [] },
          annotations: { readOnlyHint: !t.write },
        })),
      });
    case 'tools/call': {
      const tool = available.find(([name]) => name === msg.params?.name)?.[1];
      const answer = (value: string, isError = false) => ok({ content: [{ type: 'text', text: value }], isError });
      if (!tool) return answer('Dieses Werkzeug ist nicht verfügbar. Schreiben muss in Mitschrift erlaubt sein.', true);
      try {
        return answer(JSON.stringify(await tool.run(msg.params?.arguments ?? {}), null, 2));
      } catch (err) {
        return answer(err instanceof Error ? err.message : String(err), true);
      }
    }
    default:
      return JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unbekannte Methode.' } });
  }
}

let listening: Promise<unknown> | null = null;

export async function startMcp(): Promise<McpInfo> {
  listening ??= listen<{ id: number; body: string }>('mcp://request', ({ payload }) => {
    void handleMcp(payload.body).then((body) => invoke('mcp_respond', { id: payload.id, body }));
  });
  await listening;
  return invoke<McpInfo>('mcp_start');
}

export const stopMcp = () => invoke<void>('mcp_stop');
export const resetMcpToken = () => invoke<McpInfo>('mcp_reset_token');
