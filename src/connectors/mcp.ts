/**
 * Werkzeuge für KI-Agenten (Model Context Protocol). Das Rust-Backend nimmt die Anfragen an
 * und reicht sie hierher – so lesen und schreiben Agenten über denselben Speicher wie die App.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { storage, type Note, type Tag } from '@/storage';
import { createNote, createTag, tagColors } from '@/app/actions';
import { version } from '../../package.json';
import { getConfig } from './config';
import { appendNodes, markdownNodes, noteMarkdown } from './notes';

export interface McpInfo {
  url: string;
  token: string;
  command: string;
}

type Args = Record<string, unknown>;
interface Tool {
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

async function findNote(id: string): Promise<Note> {
  const note = await storage.getNote(id);
  // Gelöschte Notizen bleiben für Agenten unsichtbar.
  if (!note || !(await storage.listNotes()).some((n) => n.id === id)) throw new Error('Diese Notiz gibt es nicht.');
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

const TOOLS: Record<string, Tool> = {
  search_notes: {
    description: 'Durchsucht Titel und Text aller Notizen. Alle Wörter müssen vorkommen.',
    properties: { query: str },
    required: ['query'],
    async run(args) {
      const words = text(args, 'query').toLowerCase().split(/\s+/).filter(Boolean);
      const tags = await storage.listTags();
      const hits = [];
      for (const n of await storage.listNotes()) {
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
    description: 'Listet Notizen, zuletzt geänderte zuerst, optional nur mit einem Tag.',
    properties: { tag: str, limit: { type: 'number' } },
    async run(args) {
      const tags = await storage.listTags();
      const wanted = typeof args.tag === 'string' ? args.tag.toLowerCase() : null;
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
      return (await storage.listNotes())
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
    description: 'Listet alle Tags.',
    properties: {},
    run: async () => (await storage.listTags()).map((t) => t.name),
  },
  create_note: {
    description: 'Legt eine neue Notiz aus Markdown an.',
    properties: { title: str, markdown: str, tags: { type: 'array', items: str } },
    required: ['title', 'markdown'],
    write: true,
    async run(args) {
      const existing = await storage.listTags();
      const ids: string[] = [];
      for (const name of Array.isArray(args.tags) ? args.tags : []) {
        if (typeof name !== 'string' || !name.trim()) continue;
        const hit = existing.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
        const tag = hit ?? (await createTag(name, tagColors[existing.length % tagColors.length].value));
        if (!hit) existing.push(tag);
        ids.push(tag.id);
      }
      const content = JSON.stringify({ type: 'doc', content: await markdownNodes(text(args, 'markdown')) });
      const note = await createNote({ title: text(args, 'title'), content, tags: ids });
      return summary(note, existing);
    },
  },
  append_to_note: {
    description: 'Hängt Markdown ans Ende einer Notiz.',
    properties: { id: str, markdown: str },
    required: ['id', 'markdown'],
    write: true,
    async run(args) {
      const note = await findNote(text(args, 'id'));
      await appendNodes(note, await markdownNodes(text(args, 'markdown')));
      return { ok: true };
    },
  },
};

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
