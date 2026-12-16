import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import { generateKeyPair, openSealed, randomBytes } from '@/sync/keys';

// Server und Schlüsselspeicher sind ersetzt; geprüft wird das Verhalten der Geräte gegen einen Server, der auch lügen darf.
const AMK = randomBytes(32);
const exportAmk = vi.fn(async () => AMK);
type Calls = { method: string; path: string; body?: Record<string, string> }[];
let calls: Calls = [];
let handler: (method: string, path: string, body: Record<string, string> | undefined, headers: Record<string, string>) => unknown = () => {
  throw new Error('kein Server');
};

vi.mock('./client', () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    apiOrigin: 'https://notes.example',
    authClient: { $store: { notify() {} } },
    storeToken() {},
    api: vi.fn(async (method: string, path: string, body?: Record<string, string>, headers: Record<string, string> = {}) => {
      calls.push({ method, path, body });
      return handler(method, path, body, headers);
    }),
  };
});
vi.mock('./keyState', () => ({ exportAmk: () => exportAmk(), unlockWithAmk: vi.fn(), refreshKeyState: vi.fn() }));
vi.mock('./useSession', () => ({ currentUser: async () => ({ id: 'u1', name: '', email: 'a@example.com' }) }));

import { ApiError } from './client';
import { beginApproval } from './pairing';
import { UnlockProtocolError, approveOffer, createOffer, joinOffer, offerState, openRequest, parseOfferLink, pollUnlockRequest, startUnlockRequest } from './unlock';

const b = toBase64Url;
const approved = () => calls.filter((c) => c.path.endsWith('/approve'));

beforeEach(() => {
  calls = [];
  exportAmk.mockClear();
});

/** Ein Server für eine Freigabe-Anfrage, der sich so verhält wie `server/src/unlock.ts`; `lie` lässt ihn Werte verändern. */
function requestServer(lie: { deviceKeyForA?: string; nonceNForA?: string } = {}) {
  const s: { pkN?: string; approverKey?: string; commit?: string; nonceN?: string; nonceA?: string; status: string; sealed?: string } = { status: 'pending' };
  handler = (method, path, body, headers) => {
    if (method === 'POST' && path === '/api/unlock') {
      s.pkN = body!.publicKey;
      return { id: 'rq1-rq1-rq1-rq1-', pollSecret: 'p'.repeat(43), expiresAt: Date.now() + 120_000 };
    }
    if (path.endsWith('/poll')) {
      if (headers['X-Poll-Secret'] !== 'p'.repeat(43)) throw new ApiError(404, 'weg');
      return { status: s.status, approverKey: s.approverKey, approverCommit: s.commit, approverNonce: s.nonceA };
    }
    if (path.endsWith('/nonce')) {
      if (!s.commit || s.nonceN) throw new ApiError(409, 'nein');
      s.nonceN = body!.nonce;
      return { ok: true };
    }
    if (path.endsWith('/respond')) {
      s.approverKey = body!.approverKey;
      s.commit = body!.commit;
      return { expiresAt: Date.now() + 120_000 };
    }
    if (method === 'GET' && path === '/api/unlock/rq1-rq1-rq1-rq1-') return { status: s.status, deviceNonce: lie.nonceNForA ?? s.nonceN ?? null };
    if (path.endsWith('/reveal')) {
      s.nonceA = body!.nonce;
      return { ok: true };
    }
    if (path.endsWith('/approve')) {
      s.sealed = body!.sealedAmk;
      return { ok: true };
    }
    if (path.endsWith('/reject')) {
      s.status = 'rejected';
      return { ok: true };
    }
    throw new Error(`unerwartet ${method} ${path}`);
  };
  return s;
}

describe('Freigabe-Anfrage: Verhalten der Geräte', () => {
  it('ehrlicher Server: beide Geräte zeigen denselben Code; versiegelt wird erst nach approve()', async () => {
    const s = requestServer();
    const n = await startUnlockRequest();
    const a = await openRequest({ id: 'rq1-rq1-rq1-rq1-', deviceKey: s.pkN!, userAgent: null, place: null, expiresAt: Date.now() + 1e5 });
    expect((await pollUnlockRequest(n)).status).toBe('pending'); // N nennt seinen Zufallswert
    const codeA = await a.waitForCode();
    const p = await pollUnlockRequest(n);
    expect(p).toEqual({ status: 'viewed', code: codeA });
    expect(codeA).toMatch(/^\d{3} \d{3}$/);
    // Bis hierher: kein Konto-Schlüssel angefasst, nichts bestätigt.
    expect(exportAmk).not.toHaveBeenCalled();
    expect(approved()).toHaveLength(0);
    await a.approve();
    expect(exportAmk).toHaveBeenCalledOnce();
    expect(await openSealed(n.keys.privateKey, fromBase64Url(s.sealed!), 'unlock:rq1-rq1-rq1-rq1-')).toEqual(AMK);
  });

  it('approve() vor dem Code (und damit vor der Bestätigung des Nutzers) versiegelt nichts', async () => {
    const s = requestServer();
    await startUnlockRequest();
    const a = await openRequest({ id: 'rq1-rq1-rq1-rq1-', deviceKey: s.pkN!, userAgent: null, place: null, expiresAt: Date.now() + 1e5 });
    await expect(a.approve()).rejects.toThrow();
    expect(exportAmk).not.toHaveBeenCalled();
    expect(approved()).toHaveLength(0);
  });

  it('Server schiebt dem beantwortenden Gerät einen anderen Schlüssel des neuen Geräts unter: das neue Gerät bricht ab und beendet die Anfrage', async () => {
    const s = requestServer();
    const n = await startUnlockRequest();
    const mitm = generateKeyPair();
    const a = await openRequest({ id: 'rq1-rq1-rq1-rq1-', deviceKey: b(mitm.publicKey), userAgent: null, place: null, expiresAt: Date.now() + 1e5 });
    await pollUnlockRequest(n);
    await a.waitForCode(); // A deckt auf
    await expect(pollUnlockRequest(n)).rejects.toBeInstanceOf(UnlockProtocolError);
    expect(calls.some((c) => c.path.endsWith('/reject'))).toBe(true);
    expect(s.status).toBe('rejected');
    expect(exportAmk).not.toHaveBeenCalled();
  });

  it('Server verändert die Verpflichtung oder den aufgedeckten Zufallswert auf dem Weg zum neuen Gerät: Abbruch', async () => {
    const s = requestServer();
    const n = await startUnlockRequest();
    const a = await openRequest({ id: 'rq1-rq1-rq1-rq1-', deviceKey: s.pkN!, userAgent: null, place: null, expiresAt: Date.now() + 1e5 });
    await pollUnlockRequest(n);
    await a.waitForCode();
    s.nonceA = b(randomBytes(16)); // anderer Zufallswert als verpflichtet
    await expect(pollUnlockRequest(n)).rejects.toBeInstanceOf(UnlockProtocolError);
  });

  it('Server schiebt dem beantwortenden Gerät einen anderen Zufallswert unter: die Codes unterscheiden sich', async () => {
    const s = requestServer({ nonceNForA: b(randomBytes(16)) });
    const n = await startUnlockRequest();
    const a = await openRequest({ id: 'rq1-rq1-rq1-rq1-', deviceKey: s.pkN!, userAgent: null, place: null, expiresAt: Date.now() + 1e5 });
    await pollUnlockRequest(n);
    const codeA = await a.waitForCode();
    const p = await pollUnlockRequest(n);
    expect(p.status).toBe('viewed');
    expect((p as { code: string }).code).not.toBe(codeA);
  });

  it('das neue Gerät zeigt keinen Code, bevor der Zufallswert aufgedeckt ist', async () => {
    const s = requestServer();
    const n = await startUnlockRequest();
    await openRequest({ id: 'rq1-rq1-rq1-rq1-', deviceKey: s.pkN!, userAgent: null, place: null, expiresAt: Date.now() + 1e5 });
    expect((await pollUnlockRequest(n)).status).toBe('pending');
    expect((await pollUnlockRequest(n)).status).toBe('pending');
  });
});

describe('QR-Angebot: Verhalten der Geräte', () => {
  /** Server für ein Angebot; `swapDeviceKey` lässt ihn dem zeigenden Gerät einen anderen Schlüssel des neuen Geräts melden. */
  function offerServer(swap?: string) {
    const s: { approverKey?: string; deviceKey?: string; mac?: string; sealed?: string } = {};
    handler = (method, path, body) => {
      if (path === '/api/unlock/offers') {
        s.approverKey = body!.approverKey;
        return { id: 'of1-of1-of1-of1-', expiresAt: Date.now() + 120_000 };
      }
      if (path.endsWith('/join')) {
        s.deviceKey = body!.publicKey;
        s.mac = body!.mac;
        return { pollSecret: 'q'.repeat(43), approverKey: s.approverKey, expiresAt: Date.now() + 120_000 };
      }
      if (method === 'GET') return { status: 'pending', deviceKey: swap ?? s.deviceKey ?? null, joinMac: s.mac ?? null, userAgent: null, place: null };
      if (path.endsWith('/approve')) {
        s.sealed = body!.sealedAmk;
        return { ok: true };
      }
      throw new Error(`unerwartet ${method} ${path}`);
    };
    return s;
  }

  it('Link enthält Geheimnis; ehrlicher Ablauf: gleicher Code auf beiden Seiten, versiegelt nach approve', async () => {
    const s = offerServer();
    const offer = await createOffer();
    const link = parseOfferLink(offer.link)!;
    expect(link).toMatchObject({ offerId: 'of1-of1-of1-of1-' });
    expect(fromBase64Url(link.secret)).toEqual(offer.secret);
    const joined = await joinOffer(link);
    const st = await offerState(offer);
    expect(st.forged).toBe(false);
    expect(st.joined?.code).toBe(joined.code);
    expect(exportAmk).not.toHaveBeenCalled();
    await approveOffer(offer, st.joined!);
    expect(await openSealed(joined.keys.privateKey, fromBase64Url(s.sealed!), 'unlock:of1-of1-of1-of1-')).toEqual(AMK);
  });

  it('Server schiebt einen anderen Schlüssel unter (Nachweis passt nicht): kein Code, nichts versiegelt', async () => {
    const mitm = generateKeyPair();
    const s = offerServer(b(generateKeyPair().publicKey));
    void mitm;
    const offer = await createOffer();
    await joinOffer(parseOfferLink(offer.link)!);
    const st = await offerState(offer);
    expect(st.forged).toBe(true);
    expect(st.joined).toBeNull();
    // Selbst wenn die Oberfläche es versuchte: Der Nachweis wird vor dem Versiegeln nochmals geprüft.
    await expect(approveOffer(offer, { deviceKey: b(generateKeyPair().publicKey), mac: s.mac! })).rejects.toBeInstanceOf(UnlockProtocolError);
    expect(exportAmk).not.toHaveBeenCalled();
    expect(approved()).toHaveLength(0);
  });

  it('Server erfindet einen Nachweis (kennt das Geheimnis nicht): abgelehnt', async () => {
    offerServer();
    const offer = await createOffer();
    const forgedKey = b(generateKeyPair().publicKey);
    handler = () => ({ status: 'pending', deviceKey: forgedKey, joinMac: b(randomBytes(32)), userAgent: null, place: null });
    expect((await offerState(offer)).forged).toBe(true);
    handler = () => ({ status: 'pending', deviceKey: forgedKey, joinMac: null, userAgent: null, place: null });
    expect((await offerState(offer)).forged).toBe(true);
  });

  it('Das neue Gerät bricht ab, wenn der Server einen anderen Schlüssel des Angebots meldet als im QR-Code steht', async () => {
    offerServer();
    const offer = await createOffer();
    handler = (_method, path) => (path.endsWith('/join') ? { pollSecret: 'q'.repeat(43), approverKey: b(generateKeyPair().publicKey), expiresAt: Date.now() + 1e5 } : {});
    await expect(joinOffer(parseOfferLink(offer.link)!)).rejects.toBeInstanceOf(UnlockProtocolError);
  });

  it('Link ohne Geheimnis ist ungültig', () => {
    expect(parseOfferLink('https://x/koppeln#o=of1-of1-of1-of1-&pk=' + 'A'.repeat(43))).toBeNull();
  });
});

describe('Alte QR-Richtung (neues Gerät zeigt den Code): versiegelt wird für den Schlüssel aus dem QR-Code', () => {
  const qr = generateKeyPair();
  const link = { requestId: 'pr1-pr1-pr1-pr1-', pk: b(qr.publicKey) };

  it('Schlüssel vom Server weicht vom QR-Code ab: Abbruch, nichts gescannt oder versiegelt', async () => {
    handler = (_method, path) => (path.endsWith('/info') ? { publicKey: b(generateKeyPair().publicKey), userAgent: null, place: null } : {});
    await expect(beginApproval(link)).rejects.toThrow();
    expect(calls.some((c) => c.path.endsWith('/scan') || c.path.endsWith('/approve'))).toBe(false);
    expect(exportAmk).not.toHaveBeenCalled();
  });

  it('ehrlich: versiegelt für den Schlüssel aus dem QR-Code, erst bei approve()', async () => {
    let sealed = '';
    handler = (_method, path, body) => {
      if (path.endsWith('/info')) return { publicKey: link.pk, userAgent: null, place: null };
      if (path.endsWith('/approve')) sealed = body!.sealedAmk;
      return { ok: true };
    };
    const a = await beginApproval(link);
    expect(exportAmk).not.toHaveBeenCalled();
    await a.approve();
    expect(await openSealed(qr.privateKey, fromBase64Url(sealed), 'pairing:pr1-pr1-pr1-pr1-')).toEqual(AMK);
  });
});
