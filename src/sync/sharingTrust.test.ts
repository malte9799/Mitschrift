import 'fake-indexeddb/auto';
import '@/test/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toBase64Url, generateSecret } from './crypto';
import { generateKeyPair } from './keys';

const owner = generateKeyPair();
const anna = { current: generateKeyPair() };
const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
const entry = { noteId: 'n1', key: generateSecret(), role: 'read', createdAt: 0, kind: 'note', access: 'invited', keyVersion: 1 };

vi.mock('@/account/client', () => ({
  ApiError: class ApiError extends Error {
    constructor(public status: number, message: string) {
      super(message);
    }
  },
  authHeaders: () => ({}),
  api: vi.fn(async (method: string, path: string, body: Record<string, unknown> = {}) => {
    calls.push({ method, path, body });
    if (path === '/api/shares/lookup') return { exists: true, publicKey: toBase64Url(anna.current.publicKey) };
    if (path.endsWith('/members') && method === 'POST') return { email: body.email, status: body.sealedKey ? 'active' : 'pending' };
    return {};
  }),
}));
vi.mock('@/account/keyState', () => ({ accountKeyPair: async () => owner, getKeyState: () => 'ready' }));
vi.mock('@/account/useSession', () => ({ currentUser: async () => ({ id: 'owner' }) }));
vi.mock('@/storage/vault/mirror', () => ({ buildMirror: async () => '' }));

// sharing.ts startet beim Laden einen Timer über `window`.
Object.assign(window, { setInterval: () => 0 });
const sharing = await import('./sharing');
const { _setSharingForTest, inviteByEmail, trustInviteeKey, KeyChangedError } = sharing;
const { openShareKeyFrom } = await import('./shareKeys');

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  anna.current = generateKeyPair();
  const entries = new Map<string, unknown>([['Share0000000000000000A', entry]]);
  _setSharingForTest({
    registry: { list: () => [...entries].map(([shareId, e]) => ({ shareId, entry: e })), observe: () => () => undefined, set: () => undefined, remove: () => undefined } as never,
    source: { getMeta: () => ({ title: 'T' }), hasNote: () => true } as never,
  });
});

describe('Einladen: Schlüssel der Person wird gemerkt', () => {
  it('versiegelt mit MAC und schickt die Schlüssel-Version mit', async () => {
    const r = await inviteByEmail('Share0000000000000000A', 'anna@example.com', 'editor');
    expect(r).toEqual({ status: 'active', accountExists: true });
    const post = calls.find((c) => c.path.endsWith('/members'))!;
    expect(post.body.keyVersion).toBe(1);
    const opened = await openShareKeyFrom(anna.current.privateKey, post.body.sealedKey as string, 'Share0000000000000000A', 1, owner.publicKey);
    expect(opened).toEqual({ key: entry.key, authenticated: true });
  });

  it('anderer öffentlicher Schlüssel für dieselbe Adresse: nichts wird versiegelt, klare Meldung', async () => {
    await inviteByEmail('Share0000000000000000A', 'anna@example.com', 'viewer');
    calls.length = 0;
    const first = anna.current;
    anna.current = generateKeyPair();
    const err = await inviteByEmail('Share0000000000000000A', 'anna@example.com', 'viewer').catch((e) => e);
    expect(err).toBeInstanceOf(KeyChangedError);
    expect(err.message).toContain('Der Schlüssel von anna@example.com hat sich geändert');
    expect(calls.some((c) => c.path.endsWith('/members'))).toBe(false);
    // Nach Bestätigung geht es wieder
    trustInviteeKey('anna@example.com', toBase64Url(anna.current.publicKey));
    expect((await inviteByEmail('Share0000000000000000A', 'anna@example.com', 'viewer')).status).toBe('active');
    expect(first).not.toBe(anna.current);
  });
});
