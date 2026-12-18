import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let isTauriMock = false;
let signInResult: { error: { code?: string; message?: string; status?: number } | null } = { error: null };
const signInCalls: unknown[] = [];

vi.mock('@/platform', () => ({
  get isTauri() {
    return isTauriMock;
  },
}));
vi.mock('./client', () => ({
  authClient: {
    signIn: {
      passkey: async (o: unknown) => (signInCalls.push(o), signInResult),
    },
  },
}));

import { conditionalUiSupported, passkeyErrorText, signInPasskeySupported, signInWithPasskey } from './signInPasskey';

const webauthn = (extra: Record<string, unknown> = {}) => {
  vi.stubGlobal('window', { isSecureContext: true, PublicKeyCredential: class {} });
  vi.stubGlobal('PublicKeyCredential', Object.assign(class {}, extra));
  vi.stubGlobal('navigator', { credentials: { get: () => {}, create: () => {} } });
};

beforeEach(() => {
  isTauriMock = false;
  signInResult = { error: null };
  signInCalls.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe('Passkey-Anmeldung im Browser', () => {
  it('nur mit WebAuthn und sicherem Kontext, nie in der App', async () => {
    webauthn();
    expect(signInPasskeySupported()).toBe(true);
    isTauriMock = true;
    expect(signInPasskeySupported()).toBe(false);
    expect(await conditionalUiSupported()).toBe(false);
    isTauriMock = false;
    vi.stubGlobal('window', { isSecureContext: false, PublicKeyCredential: class {} });
    expect(signInPasskeySupported()).toBe(false);
  });

  it('bedingte Oberfläche nur, wenn der Browser sie meldet', async () => {
    webauthn();
    expect(await conditionalUiSupported()).toBe(false);
    webauthn({ isConditionalMediationAvailable: async () => true });
    expect(await conditionalUiSupported()).toBe(true);
  });

  it('Abbruch ist kein Erfolg und keine Fehlermeldung; Erfolg und Fehler werden unterschieden', async () => {
    signInResult = { error: { code: 'AUTH_CANCELLED', message: 'cancelled', status: 400 } };
    expect(await signInWithPasskey()).toEqual({ ok: false, error: null });
    signInResult = { error: { code: 'PASSKEY_NOT_FOUND', status: 401 } };
    const r = await signInWithPasskey({ autoFill: true });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Anmelde-Passkey/);
    expect(signInCalls[1]).toEqual({ autoFill: true });
    signInResult = { error: null };
    expect(await signInWithPasskey()).toEqual({ ok: true, error: null });
  });

  it('Fehlertexte: zu viele Versuche, unbekannt', () => {
    expect(passkeyErrorText({ status: 429 }, 'x')).toMatch(/Zu viele/);
    expect(passkeyErrorText({}, 'Ersatz')).toBe('Ersatz');
  });
});
