import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomBytes } from '@/sync/keys';

// Alles außer WebAuthn selbst ist ersetzt: Netzwerk (api), Schlüsselspeicher (keyState) und Sitzung.
const AMK = randomBytes(32);
const posted: Record<string, unknown>[] = [];
const unlocked: { user: string; amk: Uint8Array }[] = [];
let isTauriMock = false;

vi.mock('@/platform', () => ({
  get isTauri() {
    return isTauriMock;
  },
}));
vi.mock('./client', () => ({
  api: vi.fn(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET' && path === '/api/passkeys') return { passkeys: posted };
    if (method === 'POST' && path === '/api/passkeys') {
      posted.push({ ...body, createdAt: 1 });
      return { ok: true };
    }
    throw new Error(`unerwartet: ${method} ${path}`);
  }),
}));
vi.mock('./keyState', () => ({
  exportAmk: async () => AMK,
  unlockWithAmk: async (user: string, amk: Uint8Array) => void unlocked.push({ user, amk }),
}));
vi.mock('./useSession', () => ({ currentUser: async () => ({ id: 'u1', name: 'Anna', email: 'anna@example.com' }) }));

import { PasskeyError, addPasskey, listPasskeys, passkeySupport, unlockWithPasskey } from './passkey';

/** Ein Passkey-Gerät: PRF = HMAC(Geheimnis des Geräts, Salt). Ein anderes Geheimnis liefert andere Ausgaben. */
function fakeAuthenticator(opts: { secret?: Uint8Array; rawId?: Uint8Array; prfAtCreate?: boolean; prfEnabled?: boolean; prfAtGet?: boolean } = {}) {
  const secret = opts.secret ?? randomBytes(32);
  const rawId = opts.rawId ?? randomBytes(16);
  const { prfAtCreate = true, prfEnabled = true, prfAtGet = true } = opts;
  const prf = async (salt: BufferSource) => {
    const key = await crypto.subtle.importKey('raw', secret as unknown as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return crypto.subtle.sign('HMAC', key, salt);
  };
  const seen: unknown[] = [];
  type Ext = { eval?: { first: BufferSource }; evalByCredential?: Record<string, { first: BufferSource }> };
  const credentials = {
    async create(o: { publicKey: { extensions: { prf: Ext } } }) {
      seen.push(o);
      const out = prfAtCreate ? { results: { first: await prf(o.publicKey.extensions.prf.eval!.first) } } : {};
      return { rawId: rawId.buffer.slice(0), getClientExtensionResults: () => ({ prf: { enabled: prfEnabled, ...out } }) };
    },
    async get(o: { publicKey: { extensions: { prf: Ext } } }) {
      seen.push(o);
      const e = o.publicKey.extensions.prf;
      const salt = e.eval?.first ?? Object.values(e.evalByCredential ?? {})[0].first;
      const out = await prf(salt);
      return { rawId: rawId.buffer.slice(0), getClientExtensionResults: () => ({ prf: prfAtGet ? { results: { first: out } } : {} }) };
    },
  };
  return { credentials, seen, rawId };
}

function setup(auth: ReturnType<typeof fakeAuthenticator>, host = 'notes.maltee.dev') {
  vi.stubGlobal('window', { isSecureContext: true, PublicKeyCredential: class {} });
  vi.stubGlobal('PublicKeyCredential', class {});
  vi.stubGlobal('location', { hostname: host });
  vi.stubGlobal('navigator', { credentials: auth.credentials });
}

beforeEach(() => {
  posted.length = 0;
  unlocked.length = 0;
  isTauriMock = false;
});
afterEach(() => vi.unstubAllGlobals());

describe('Passkey mit PRF', () => {
  it('anlegen und entsperren: derselbe Konto-Schlüssel kommt heraus; RP-ID ist der Hostname', async () => {
    const a = fakeAuthenticator();
    setup(a);
    const info = await addPasskey('Safari auf macOS');
    expect(posted).toHaveLength(1);
    expect(info.label).toBe('Safari auf macOS');
    expect((a.seen[0] as { publicKey: { rp: { id: string }; authenticatorSelection: Record<string, unknown> } }).publicKey.rp.id).toBe('notes.maltee.dev');
    expect((a.seen[0] as { publicKey: { authenticatorSelection: Record<string, unknown> } }).publicKey.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
    await unlockWithPasskey((await listPasskeys()) as never);
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0].user).toBe('u1');
    expect(unlocked[0].amk).toEqual(AMK);
    // Der Server bekommt nur Salt und Verpacktes, nie den Konto-Schlüssel oder die PRF-Ausgabe.
    expect(JSON.stringify(posted)).not.toContain(Buffer.from(AMK).toString('base64url'));
  });

  it('liefert das Anlegen keine PRF-Ausgabe, aber „enabled“: eine zweite Abfrage holt sie', async () => {
    const a = fakeAuthenticator({ prfAtCreate: false });
    setup(a);
    await addPasskey('iPhone');
    expect(a.seen).toHaveLength(2);
    await unlockWithPasskey((await listPasskeys()) as never);
    expect(unlocked[0].amk).toEqual(AMK);
  });

  it('ohne PRF: klare Fehlermeldung, nichts wird beim Server abgelegt', async () => {
    setup(fakeAuthenticator({ prfAtCreate: false, prfEnabled: false }));
    const err = await addPasskey('Sicherheitsschlüssel').catch((e) => e);
    expect(err).toBeInstanceOf(PasskeyError);
    expect(err.code).toBe('no-prf');
    expect(err.message).toMatch(/PRF/);
    expect(posted).toHaveLength(0);
  });

  it('falsche PRF-Ausgabe beim Entsperren (anderes Geheimnis): scheitert, entsperrt nicht', async () => {
    const a = fakeAuthenticator();
    setup(a);
    await addPasskey('Gerät A');
    setup(fakeAuthenticator({ rawId: a.rawId, secret: randomBytes(32) })); // gleiche Kennung, aber andere PRF-Ausgabe
    await expect(unlockWithPasskey((await listPasskeys()) as never)).rejects.toMatchObject({ code: 'failed' });
    expect(unlocked).toHaveLength(0);
  });

  it('beim Entsperren ohne PRF-Ergebnis: Fehler „no-prf“', async () => {
    const first = fakeAuthenticator();
    setup(first);
    await addPasskey('Gerät A');
    setup(fakeAuthenticator({ rawId: first.rawId, prfAtGet: false }));
    await expect(unlockWithPasskey((await listPasskeys()) as never)).rejects.toMatchObject({ code: 'no-prf' });
    expect(unlocked).toHaveLength(0);
  });

  it('Erkennung: in der Tauri-App nie; ohne WebAuthn nein; sonst „maybe“ (oder die Angabe des Browsers)', async () => {
    setup(fakeAuthenticator());
    isTauriMock = true;
    expect(await passkeySupport()).toBe('no');
    isTauriMock = false;
    expect(await passkeySupport()).toBe('maybe');
    vi.stubGlobal('PublicKeyCredential', Object.assign(class {}, { getClientCapabilities: async () => ({ 'extension:prf': false }) }));
    vi.stubGlobal('window', { isSecureContext: true, PublicKeyCredential: class {} });
    expect(await passkeySupport()).toBe('no');
    vi.stubGlobal('PublicKeyCredential', Object.assign(class {}, { getClientCapabilities: async () => ({ 'extension:prf': true }) }));
    expect(await passkeySupport()).toBe('yes');
    vi.stubGlobal('window', { isSecureContext: false });
    expect(await passkeySupport()).toBe('no');
  });
});
