import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import {
  NONCE_BYTES,
  approverCommitment,
  generateKeyPair,
  offerJoinMac,
  openSealed,
  pairingCode,
  randomBytes,
  seal,
  unlockCheckCode,
  verifyApproverCommitment,
  verifyOfferJoinMac,
  type KeyPair,
} from '@/sync/keys';
import { isTauri } from '@/platform';
import { linkOrigin } from '@/sync/transport';
import { ApiError, api, apiOrigin, authClient, storeToken } from './client';
import { exportAmk, refreshKeyState, unlockWithAmk } from './keyState';
import { currentUser } from './useSession';

/**
 * Entsperren ohne Wiederherstellungsschlüssel, über andere Geräte desselben Kontos. Zwei Richtungen:
 *  1. gesperrtes Gerät fragt an (`startUnlockRequest`) – ein entsperrtes Gerät des Kontos beantwortet (`openRequest`),
 *  2. entsperrtes Gerät zeigt einen QR-Code (`createOffer`) – das neue Gerät, auch ohne Anmeldung, tritt bei (`joinOffer`).
 * Der Konto-Schlüssel wird für den Einmal-Schlüssel des neuen Geräts versiegelt (AAD `unlock:<id>`) – und erst, wenn der Nutzer auf dem
 * entsperrten Gerät bestätigt hat. Beide Bildschirme zeigen denselben sechsstelligen Abgleichscode.
 *
 * Schutz vor einem bösartigen Server:
 *  - Anfrage: Commit-Reveal (siehe `keys.ts`), der Code hängt von beiden Schlüsseln und beiden Zufallswerten ab und ist nicht durchprobierbar.
 *  - Angebot: Ein Geheimnis `s` steht im QR-Code (Fragment, nie am Server). Das neue Gerät schickt seinen Schlüssel samt HMAC(s, …); das zeigende Gerät
 *    prüft ihn, bevor es Code oder Versiegeln zulässt.
 */
const aad = (id: string) => `unlock:${id}`;
const secretHeader = (secret: string) => ({ 'X-Poll-Secret': secret });
const enc = (id: string) => encodeURIComponent(id);

/** Die Überprüfung zwischen den Geräten ist fehlgeschlagen: etwas wurde verändert. Nicht weitermachen. */
export class UnlockProtocolError extends Error {}
export const PROTOCOL_FAILED = 'Die Überprüfung zwischen den Geräten ist fehlgeschlagen. Möglicherweise greift jemand ein. Abgebrochen – versuche es später noch einmal oder nutze den Wiederherstellungsschlüssel.';

export type UnlockPoll = { status: 'pending' } | { status: 'viewed'; code: string } | { status: 'approved' | 'rejected' | 'expired' };

interface PollJson {
  status: string;
  approverKey?: string;
  approverCommit?: string;
  approverNonce?: string;
}

async function rawPoll(id: string, pollSecret: string): Promise<PollJson | null> {
  try {
    return await api<PollJson>('GET', `/api/unlock/${enc(id)}/poll`, undefined, secretHeader(pollSecret));
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

// ---- 1. Gesperrtes Gerät fragt an ------------------------------------------------------------------------------------------

export interface UnlockRequest {
  id: string;
  pollSecret: string;
  expiresAt: number;
  keys: KeyPair;
  /** Zufallswert für die aktuelle Verpflichtung des beantwortenden Geräts (nach dessen Verpflichtung gebildet). */
  nonce: Uint8Array | null;
  sentFor: string | null;
}

export async function startUnlockRequest(): Promise<UnlockRequest> {
  const keys = generateKeyPair();
  const r = await api<{ id: string; pollSecret: string; expiresAt: number }>('POST', '/api/unlock', { publicKey: toBase64Url(keys.publicKey) });
  return { ...r, keys, nonce: null, sentFor: null };
}

let liveRequest: Promise<UnlockRequest> | null = null;

/**
 * Die laufende Anfrage dieses Geräts (oder eine neue, wenn es keine gibt oder sie gleich abläuft). So legt ein erneutes Öffnen des
 * Bildschirms keine zweite Anfrage an, die auf anderen Geräten als zweiter Dialog erscheinen würde.
 */
export async function ensureUnlockRequest(): Promise<UnlockRequest> {
  if (liveRequest) {
    const r = await liveRequest.catch(() => null);
    if (r && r.expiresAt - Date.now() > 5000) return r;
  }
  const p = startUnlockRequest();
  liveRequest = p;
  p.catch(() => liveRequest === p && (liveRequest = null));
  return p;
}
export const dropUnlockRequest = () => {
  liveRequest = null;
};

/**
 * Stand der Anfrage. Sobald ein Gerät mit seiner Verpflichtung antwortet, nennt dieses Gerät seinen Zufallswert; nach dem Aufdecken wird die
 * Verpflichtung geprüft (mit dem eigenen Schlüssel!) und erst dann der Code gezeigt (`viewed`). Weicht etwas ab: `UnlockProtocolError`.
 */
export async function pollUnlockRequest(r: UnlockRequest): Promise<UnlockPoll> {
  const j = await rawPoll(r.id, r.pollSecret);
  if (!j) return { status: 'expired' };
  if (j.status === 'approved' || j.status === 'rejected') return { status: j.status };
  if (j.status !== 'pending') return { status: 'expired' };
  if (!j.approverKey || !j.approverCommit) {
    // Noch kein Gerät (oder eines hat losgelassen): die nächste Verpflichtung bekommt einen neuen Zufallswert.
    r.sentFor = null;
    r.nonce = null;
    return { status: 'pending' };
  }
  if (r.sentFor !== j.approverCommit) {
    const nonce = randomBytes(NONCE_BYTES);
    try {
      await api('POST', `/api/unlock/${enc(r.id)}/nonce`, { nonce: toBase64Url(nonce) }, secretHeader(r.pollSecret));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return { status: 'pending' };
      throw e;
    }
    r.nonce = nonce;
    r.sentFor = j.approverCommit;
  }
  if (!j.approverNonce || !r.nonce) return { status: 'pending' };
  const pkA = fromBase64Url(j.approverKey);
  const nonceA = fromBase64Url(j.approverNonce);
  if (!(await verifyApproverCommitment(fromBase64Url(j.approverCommit), pkA, r.keys.publicKey, nonceA))) {
    // Jemand hat Schlüssel oder Werte verändert: Anfrage beenden, damit auch das andere Gerät nichts mehr freigibt.
    void api('POST', `/api/unlock/${enc(r.id)}/reject`, {}).catch(() => undefined);
    throw new UnlockProtocolError(PROTOCOL_FAILED);
  }
  return { status: 'viewed', code: await unlockCheckCode(r.keys.publicKey, pkA, nonceA, r.nonce) };
}

/** Bestätigt: Konto-Schlüssel abholen und entsperren. */
export async function claimUnlockRequest(r: UnlockRequest): Promise<void> {
  const { sealedAmk } = await api<{ sealedAmk: string }>('POST', `/api/unlock/${enc(r.id)}/claim`, {}, secretHeader(r.pollSecret));
  const user = await currentUser();
  if (!user) throw new ApiError(401, 'Bitte anmelden.');
  await unlockWithAmk(user.id, await openSealed(r.keys.privateKey, fromBase64Url(sealedAmk), aad(r.id)));
  await refreshKeyState();
}

// ---- Entsperrtes Gerät beantwortet --------------------------------------------------------------------------------------------

export interface IncomingRequest {
  id: string;
  deviceKey: string;
  userAgent: string | null;
  place: string | null;
  expiresAt: number;
  taken: boolean;
}

export async function listUnlockRequests(): Promise<IncomingRequest[]> {
  const { requests } = await api<{ requests: IncomingRequest[] }>('GET', '/api/unlock');
  return requests;
}

export interface Answer {
  id: string;
  device: { userAgent: string | null; place: string | null };
  expiresAt: number;
  /**
   * Wartet auf den Zufallswert des anfragenden Geräts, deckt dann den eigenen auf und liefert den sechsstelligen Abgleichscode.
   * Nichts wird versiegelt, bevor der Nutzer `approve()` aufruft.
   */
  waitForCode(signal?: { cancelled: boolean }): Promise<string>;
  approve(): Promise<void>;
  reject(): Promise<void>;
  /** Anfrage wieder freigeben (Dialog zu), damit ein anderes Gerät sie übernehmen kann. */
  release(): Promise<void>;
}

/**
 * Anfrage übernehmen (wer zuerst kommt): Einmal-Schlüssel und Zufallswert erzeugen, Verpflichtung H(pkA ‖ pkN ‖ nonceA) ablegen, mit dem pkN, den dieses
 * Gerät sieht. Wirft 409, wenn ein anderes Gerät sie schon hat.
 */
export async function openRequest(req: Pick<IncomingRequest, 'id' | 'deviceKey' | 'userAgent' | 'place' | 'expiresAt'>): Promise<Answer> {
  const id = req.id;
  const mine = generateKeyPair();
  const approverKey = toBase64Url(mine.publicKey);
  const nonceA = randomBytes(NONCE_BYTES);
  const pkN = fromBase64Url(req.deviceKey);
  const commit = toBase64Url(await approverCommitment(mine.publicKey, pkN, nonceA));
  const base = `/api/unlock/${enc(id)}`;
  const info = await api<{ expiresAt: number }>('POST', `${base}/respond`, { approverKey, commit });
  let code: string | null = null;
  let pending: Promise<string> | null = null;

  const wait = async (signal?: { cancelled: boolean }): Promise<string> => {
    for (;;) {
      if (signal?.cancelled) throw new Error('abgebrochen');
      const g = await api<{ status: string; deviceNonce: string | null }>('GET', base);
      if (g.status !== 'pending') throw new Error('Die Anfrage ist erledigt.');
      if (g.deviceNonce) {
        const nonceN = fromBase64Url(g.deviceNonce);
        await api('POST', `${base}/reveal`, { approverKey, nonce: toBase64Url(nonceA) });
        return unlockCheckCode(pkN, mine.publicKey, nonceA, nonceN);
      }
      if (Date.now() >= info.expiresAt) throw new Error('Die Anfrage ist abgelaufen.');
      await new Promise((r) => setTimeout(r, 700));
    }
  };

  return {
    id,
    device: { userAgent: req.userAgent, place: req.place },
    expiresAt: info.expiresAt,
    waitForCode(signal) {
      return (pending ??= wait(signal).then(
        (c) => ((code = c), c),
        (e) => ((pending = null), Promise.reject(e)),
      ));
    },
    async approve() {
      // Erst nach angezeigtem Code und Bestätigung des Nutzers: Konto-Schlüssel holen und versiegeln.
      if (!code) throw new Error('Der Abgleichscode liegt noch nicht vor.');
      const sealed = await seal(pkN, await exportAmk(), aad(id));
      await api('POST', `${base}/approve`, { approverKey, deviceKey: req.deviceKey, sealedAmk: toBase64Url(sealed) });
    },
    reject: () => api('POST', `${base}/reject`, {}).then(() => undefined),
    release: () => api('POST', `${base}/release`, { approverKey }).then(() => undefined),
  };
}

// ---- 2. Entsperrtes Gerät zeigt einen QR-Code ---------------------------------------------------------------------------------

export interface Offer {
  id: string;
  expiresAt: number;
  /** `<Ursprung>/koppeln#o=<Angebot>&pk=<Einmal-Schlüssel>&s=<Geheimnis>` – der Teil nach `#` geht nie an einen Server. */
  link: string;
  keys: KeyPair;
  /** Geheimnis aus dem QR-Code: damit prüft dieses Gerät den Nachweis des beitretenden Geräts. */
  secret: Uint8Array;
}

export const offerLink = (id: string, pk: string, secret: string) => `${linkOrigin(isTauri, { origin: apiOrigin })}/koppeln#o=${id}&pk=${pk}&s=${secret}`;

export async function createOffer(): Promise<Offer> {
  const keys = generateKeyPair();
  const secret = randomBytes(32);
  const pk = toBase64Url(keys.publicKey);
  const r = await api<{ id: string; expiresAt: number }>('POST', '/api/unlock/offers', { approverKey: pk });
  return { ...r, link: offerLink(r.id, pk, toBase64Url(secret)), keys, secret };
}

let liveOffer: Promise<Offer> | null = null;

/** Wie `ensureUnlockRequest`: dasselbe Angebot weiterzeigen, solange es gültig ist. */
export async function ensureOffer(): Promise<Offer> {
  if (liveOffer) {
    const o = await liveOffer.catch(() => null);
    if (o && o.expiresAt - Date.now() > 5000) return o;
  }
  const p = createOffer();
  liveOffer = p;
  p.catch(() => liveOffer === p && (liveOffer = null));
  return p;
}
export const dropOffer = () => {
  liveOffer = null;
};

export interface JoinedDevice {
  deviceKey: string;
  mac: string;
  userAgent: string | null;
  place: string | null;
  code: string;
}

export interface OfferState {
  status: 'pending' | 'approved' | 'rejected' | 'claimed';
  /** Erst gesetzt, wenn ein Gerät mit gültigem Nachweis beigetreten ist. */
  joined: JoinedDevice | null;
  /** Ein Gerät ist beigetreten, aber der Nachweis stimmt nicht (der Server hat einen Schlüssel untergeschoben): nichts anzeigen, nichts versiegeln. */
  forged: boolean;
}

export async function offerState(o: Offer): Promise<OfferState> {
  const g = await api<{ status: OfferState['status']; deviceKey: string | null; joinMac: string | null; userAgent: string | null; place: string | null }>('GET', `/api/unlock/${enc(o.id)}`);
  if (!g.deviceKey) return { status: g.status, joined: null, forged: false };
  const pkN = fromBase64Url(g.deviceKey);
  if (!g.joinMac || !(await verifyOfferJoinMac(o.secret, o.id, pkN, g.joinMac))) return { status: g.status, joined: null, forged: true };
  return { status: g.status, forged: false, joined: { deviceKey: g.deviceKey, mac: g.joinMac, userAgent: g.userAgent, place: g.place, code: await pairingCode(o.keys.publicKey, pkN) } };
}

/** Versiegelt den Konto-Schlüssel für das beigetretene Gerät – nach nochmaliger Prüfung des Nachweises und nur nach Bestätigung des Nutzers. */
export async function approveOffer(o: Offer, joined: Pick<JoinedDevice, 'deviceKey' | 'mac'>): Promise<void> {
  const pkN = fromBase64Url(joined.deviceKey);
  if (!(await verifyOfferJoinMac(o.secret, o.id, pkN, joined.mac))) throw new UnlockProtocolError(PROTOCOL_FAILED);
  const sealed = await seal(pkN, await exportAmk(), aad(o.id));
  await api('POST', `/api/unlock/${enc(o.id)}/approve`, { deviceKey: joined.deviceKey, sealedAmk: toBase64Url(sealed) });
}

export const rejectOffer = (o: Offer) => api('POST', `/api/unlock/${enc(o.id)}/reject`, {}).then(() => undefined);

// ---- Neues Gerät tritt dem QR-Code bei ----------------------------------------------------------------------------------------

/** Liest `…/koppeln#o=<Angebot>&pk=<Schlüssel>&s=<Geheimnis>`. */
export function parseOfferLink(text: string): { offerId: string; pk: string; secret: string } | null {
  const hash = text.includes('#') ? text.slice(text.indexOf('#') + 1) : text;
  const p = new URLSearchParams(hash.trim());
  const offerId = p.get('o') ?? '';
  const pk = p.get('pk') ?? '';
  const secret = p.get('s') ?? '';
  return /^[A-Za-z0-9_-]{16,64}$/.test(offerId) && /^[A-Za-z0-9_-]{43}$/.test(pk) && /^[A-Za-z0-9_-]{43}$/.test(secret) ? { offerId, pk, secret } : null;
}

export interface Joined {
  id: string;
  pollSecret: string;
  expiresAt: number;
  keys: KeyPair;
  /** Sechsstelliger Abgleichscode; steht auch auf dem Gerät mit dem QR-Code. */
  code: string;
}

const joins = new Map<string, Promise<Joined>>();

/** Beitreten, aber je Angebot nur einmal (auch wenn die Seite zweimal rendert). */
export function joinOnce(link: { offerId: string; pk: string; secret: string }): Promise<Joined> {
  let p = joins.get(link.offerId);
  if (!p) joins.set(link.offerId, (p = joinOffer(link)));
  return p;
}

/**
 * Beitreten (ohne Anmeldung) mit dem Nachweis HMAC(Geheimnis aus dem QR-Code, …). Weicht der Schlüssel des Servers vom QR-Code ab, bricht das ab –
 * der Server darf keinen anderen unterschieben.
 */
export async function joinOffer(link: { offerId: string; pk: string; secret: string }): Promise<Joined> {
  const keys = generateKeyPair();
  const mac = await offerJoinMac(fromBase64Url(link.secret), link.offerId, keys.publicKey);
  const r = await api<{ pollSecret: string; approverKey: string; expiresAt: number }>('POST', `/api/unlock/${enc(link.offerId)}/join`, { publicKey: toBase64Url(keys.publicKey), mac });
  if (r.approverKey !== link.pk) throw new UnlockProtocolError(PROTOCOL_FAILED);
  return { id: link.offerId, pollSecret: r.pollSecret, expiresAt: r.expiresAt, keys, code: await pairingCode(fromBase64Url(link.pk), keys.publicKey) };
}

export async function pollJoined(j: Joined): Promise<UnlockPoll> {
  const p = await rawPoll(j.id, j.pollSecret);
  if (!p) return { status: 'expired' };
  if (p.status === 'approved' || p.status === 'rejected') return { status: p.status };
  return { status: p.status === 'pending' ? 'pending' : 'expired' };
}

/** Bestätigt: Sitzung (Cookie bzw. Bearer-Token) und Konto-Schlüssel abholen, Gerät entsperren. */
export async function claimJoined(j: Joined): Promise<void> {
  const res = await fetch(`${apiOrigin}/api/auth/pairing/claim-offer`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ offerId: j.id, pollSecret: j.pollSecret }),
  });
  if (!res.ok) throw new ApiError(res.status, 'Das Angebot ist abgelaufen oder schon benutzt.');
  const token = res.headers.get('set-auth-token');
  if (token) await storeToken(token);
  const { userId, sealedAmk } = (await res.json()) as { userId: string; sealedAmk: string };
  await unlockWithAmk(userId, await openSealed(j.keys.privateKey, fromBase64Url(sealedAmk), aad(j.id)));
  authClient.$store.notify('$sessionSignal');
  await refreshKeyState();
}
