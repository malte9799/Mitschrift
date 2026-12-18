/** GitHub: Status zu verlinkten Issues und Pull Requests und die eigenen offenen Aufgaben. */
import { netFetch, readJson } from './net';
import { getSecret } from './secrets';
import type { PMNode } from '@/export/model';

export interface GithubItem {
  title: string;
  state: 'Offen' | 'Geschlossen' | 'Gemergt' | 'Entwurf';
  ref: string;
}

interface ApiIssue {
  title: string;
  state: 'open' | 'closed';
  number: number;
  html_url: string;
  repository_url: string;
  draft?: boolean;
  pull_request?: { merged_at: string | null };
}

const ITEM_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)/;

export const isGithubItem = (href: string) => ITEM_URL.test(href);

async function api<T>(path: string): Promise<T> {
  const token = await getSecret('github');
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'Mitschrift' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return readJson<T>(await netFetch(`https://api.github.com${path}`, { headers }), 'GitHub');
}

const cache = new Map<string, Promise<GithubItem>>();

export function githubItem(href: string): Promise<GithubItem> {
  const [, owner, repo, number] = ITEM_URL.exec(href)!;
  const path = `/repos/${owner}/${repo}/issues/${number}`;
  let hit = cache.get(path);
  if (!hit) {
    hit = api<ApiIssue>(path).then((i) => ({
      title: i.title,
      state: i.pull_request?.merged_at ? 'Gemergt' : i.state === 'closed' ? 'Geschlossen' : i.draft ? 'Entwurf' : 'Offen',
      ref: `${owner}/${repo}#${number}`,
    }));
    hit.catch(() => cache.delete(path));
    // Stände veralten – nach ein paar Minuten neu fragen.
    setTimeout(() => cache.delete(path), 5 * 60_000);
    cache.set(path, hit);
  }
  return hit;
}

export async function githubLogin(): Promise<string> {
  return (await api<{ login: string }>('/user')).login;
}

/** Die mir zugewiesenen offenen Issues und PRs als Aufgabenliste. */
export async function myOpenItems(): Promise<PMNode[]> {
  if (!(await getSecret('github'))) throw new Error('Hinterlege zuerst ein GitHub-Token („Verbinden“ in der Seitenleiste).');
  const items = await api<ApiIssue[]>('/issues?filter=assigned&state=open&per_page=50');
  if (!items.length) return [];
  return [
    {
      type: 'taskList',
      content: items.map((i) => ({
        type: 'taskItem',
        attrs: { checked: false },
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: `${i.repository_url.split('/repos/')[1]}#${i.number}`, marks: [{ type: 'link', attrs: { href: i.html_url } }] },
              { type: 'text', text: ` ${i.title}` },
            ],
          },
        ],
      })),
    },
  ];
}
