import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import { generateKeyPair, openSealed, pairingCode, seal, type KeyPair } from '@/sync/keys';
import { ApiError, api, apiOrigin, authClient, storeToken } from './client';
import { exportAmk, refreshKeyState, unlockWithAmk } from './keyState';
import { currentUser } from './useSession';

/**
 * Entsperren ohne Wiederherstellungsschlüssel, über andere Geräte desselben Kontos. Drei Seiten:
 *  1. gesperrtes Gerät fragt an (`startUnlockRequest`) – ein entsperrtes Gerät des Kontos beantwortet (`openRequest`),
 *  2. entsperrtes Gerät zeigt einen QR-Code (`createOffer`) – das neue Gerät, auch ohne Anmeldung, tritt bei (`joinOffer`).
 * Der Konto-Schlüssel wird für den Einmal-Schlüssel des neuen Geräts versiegelt (AAD `unlock:<id>`); beide Bildschirme zeigen denselben
 * sechsstelligen Abgleichscode aus beiden Einmal-Schlüsseln.
 */
const aad = (id: string) => `unlock:${id}`;
const secretHeader = (secret: string) => ({ 'X-Poll-Secret': secret });

export type UnlockPoll = { status: 'pending' } | { status: 'viewed'; code: string } | { status: 'approved' | 'rejected' | 'expired' };

async function poll(id: string, pollSecret: string, mine: KeyPair): Promise<UnlockPoll> {
  const res = await fetch(`${apiOrigin}/api/unlock/${encodeURIComponent(id)}/poll`, { headers: secretHeader(pollSecret), credentials: 'include' });
  if (res.status === 404) return { status: 'expired' };
  if (!res.ok) throw new ApiError(res.status, `Server: ${res.status}`);
  const j = (await res.json()) as { status: string; approverKey?: string };
  if (j.status === 'approved' || j.status === 'rejected') return { status: j.status };
  if (j.status === 'pending' && j.approverKey) return { status: 'viewed', code: await pairingCode(mine.publicKey, fromBase64Url(j.approverKey)) };
  return { status: j.status === 'pending' ? 'pending' : 'expired' };
}

// ---- 1. Gesperrtes Gerät fragt an ------------------------------------------------------------------------------------------

export interface UnlockRequest {
  id: string;
  pollSecret: string;
  expiresAt: number;
  keys: KeyPair;
}

export async function startUnlockRequest(): Promise<UnlockRequest> {
  const keys = generateKeyPair();
  const r = await api<{ id: string; pollSecret: string; expiresAt: number }>('POST', '/api/unlock', { publicKey: toBase64Url(keys.publicKey) });
  return { ...r, keys };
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

/** Stand der Anfrage; `viewed` heißt: ein Gerät zeigt sie gerade an – mit dem Abgleichscode, der dort auch steht. */
export const pollUnlockRequest = (r: UnlockRequest) => poll(r.id, r.pollSecret, r.keys);

/** Bestätigt: Konto-Schlüssel abholen und entsperren. */
export async function claimUnlockRequest(r: UnlockRequest): Promise<void> {
  const { sealedAmk } = await api<{ sealedAmk: string }>('POST', `/api/unlock/${encodeURIComponent(r.id)}/claim`, {}, secretHeader(r.pollSecret));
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
  const { requests } = await api<{ requests: (Omit<IncomingRequest, 'deviceKey'> & { deviceKey: string })[] }>('GET', '/api/unlock');
  return requests;
}

export interface Answer {
  id: string;
  device: { userAgent: string | null; place: string | null };
  expiresAt: number;
  /** Sechsstelliger Abgleichscode: muss auf dem anfragenden Gerät genauso stehen. */
  code: string;
  approve(): Promise<void>;
  reject(): Promise<void>;
  /** Anfrage wieder freigeben (Dialog zu), damit ein anderes Gerät sie übernehmen kann. */
  release(): Promise<void>;
}

/** Anfrage übernehmen (wer zuerst kommt) und den Abgleichscode bilden. Wirft 409, wenn ein anderes Gerät sie schon hat. */
export async function openRequest(id: string): Promise<Answer> {
  const mine = generateKeyPair();
  const approverKey = toBase64Url(mine.publicKey);
  const base = `/api/unlock/${encodeURIComponent(id)}`;
  const info = await api<{ deviceKey: string; userAgent: string | null; place: string | null; expiresAt: number }>('POST', `${base}/respond`, { approverKey });
  const deviceKey = fromBase64Url(info.deviceKey);
  return {
    id,
    device: { userAgent: info.userAgent, place: info.place },
    expiresAt: info.expiresAt,
    code: await pairingCode(deviceKey, mine.publicKey),
    async approve() {
      const sealed = await seal(deviceKey, await exportAmk(), aad(id));
      await api('POST', `${base}/approve`, { approverKey, deviceKey: info.deviceKey, sealedAmk: toBase64Url(sealed) });
    },
    reject: () => api('POST', `${base}/reject`, {}).then(() => undefined),
    release: () => api('POST', `${base}/release`, { approverKey }).then(() => undefined),
  };
}

// ---- 2. Entsperrtes Gerät zeigt einen QR-Code ---------------------------------------------------------------------------------

export interface Offer {
  id: string;
  expiresAt: number;
  /** `<Ursprung>/koppeln#o=<Angebot>&pk=<Einmal-Schlüssel>` – der Teil nach `#` geht nie an einen Server. */
  link: string;
  keys: KeyPair;
}

export const offerLink = (id: string, pk: string) => `${apiOrigin}/koppeln#o=${id}&pk=${pk}`;

export async function createOffer(): Promise<Offer> {
  const keys = generateKeyPair();
  const pk = toBase64Url(keys.publicKey);
  const r = await api<{ id: string; expiresAt: number }>('POST', '/api/unlock/offers', { approverKey: pk });
  return { ...r, link: offerLink(r.id, pk), keys };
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

export interface OfferState {
  status: 'pending' | 'approved' | 'rejected' | 'claimed';
  /** Erst gesetzt, wenn ein Gerät beigetreten ist. */
  joined: { deviceKey: string; userAgent: string | null; place: string | null; code: string } | null;
}

export async function offerState(o: Offer): Promise<OfferState> {
  const g = await api<{ status: OfferState['status']; deviceKey: string | null; userAgent: string | null; place: string | null }>('GET', `/api/unlock/${encodeURIComponent(o.id)}`);
  return {
    status: g.status,
    joined: g.deviceKey ? { deviceKey: g.deviceKey, userAgent: g.userAgent, place: g.place, code: await pairingCode(o.keys.publicKey, fromBase64Url(g.deviceKey)) } : null,
  };
}

export async function approveOffer(o: Offer, deviceKey: string): Promise<void> {
  const sealed = await seal(fromBase64Url(deviceKey), await exportAmk(), aad(o.id));
  await api('POST', `/api/unlock/${encodeURIComponent(o.id)}/approve`, { deviceKey, sealedAmk: toBase64Url(sealed) });
}

export const rejectOffer = (o: Offer) => api('POST', `/api/unlock/${encodeURIComponent(o.id)}/reject`, {}).then(() => undefined);

// ---- Neues Gerät tritt dem QR-Code bei ----------------------------------------------------------------------------------------

/** Liest `…/koppeln#o=<Angebot>&pk=<Schlüssel>`. */
export function parseOfferLink(text: string): { offerId: string; pk: string } | null {
  const hash = text.includes('#') ? text.slice(text.indexOf('#') + 1) : text;
  const p = new URLSearchParams(hash.trim());
  const offerId = p.get('o') ?? '';
  const pk = p.get('pk') ?? '';
  return /^[A-Za-z0-9_-]{16,64}$/.test(offerId) && /^[A-Za-z0-9_-]{43}$/.test(pk) ? { offerId, pk } : null;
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
export function joinOnce(link: { offerId: string; pk: string }): Promise<Joined> {
  let p = joins.get(link.offerId);
  if (!p) joins.set(link.offerId, (p = joinOffer(link)));
  return p;
}

/** Beitreten (ohne Anmeldung). Weicht der Schlüssel des Servers vom QR-Code ab, bricht das ab – der Server darf keinen anderen unterschieben. */
export async function joinOffer(link: { offerId: string; pk: string }): Promise<Joined> {
  const keys = generateKeyPair();
  const r = await api<{ pollSecret: string; approverKey: string; expiresAt: number }>('POST', `/api/unlock/${encodeURIComponent(link.offerId)}/join`, { publicKey: toBase64Url(keys.publicKey) });
  if (r.approverKey !== link.pk) throw new Error('Der QR-Code passt nicht zur Anfrage des Servers. Abgebrochen.');
  return { id: link.offerId, pollSecret: r.pollSecret, expiresAt: r.expiresAt, keys, code: await pairingCode(fromBase64Url(link.pk), keys.publicKey) };
}

export const pollJoined = (j: Joined) => poll(j.id, j.pollSecret, j.keys).then((p): UnlockPoll => (p.status === 'viewed' ? { status: 'pending' } : p));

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
  if (token) storeToken(token);
  const { userId, sealedAmk } = (await res.json()) as { userId: string; sealedAmk: string };
  await unlockWithAmk(userId, await openSealed(j.keys.privateKey, fromBase64Url(sealedAmk), aad(j.id)));
  authClient.$store.notify('$sessionSignal');
  await refreshKeyState();
}
