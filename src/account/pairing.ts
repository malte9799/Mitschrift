import { fromBase64Url, toBase64Url } from '@/sync/crypto';
import { generateKeyPair, openSealed, pairingCode, seal, type KeyPair } from '@/sync/keys';
import { isTauri } from '@/platform';
import { linkOrigin } from '@/sync/transport';
import { ApiError, api, apiOrigin, authClient, storeToken } from './client';
import { exportAmk, refreshKeyState, unlockWithAmk } from './keyState';

/**
 * QR-Kopplung, Seite des NEUEN Geräts: Einmal-Schlüsselpaar erzeugen, Anfrage beim Server stellen, QR-Code zeigen,
 * auf die Bestätigung warten, dann Sitzung und (für den Einmal-Schlüssel versiegelten) Konto-Schlüssel abholen.
 */
export interface PairingRequest {
  requestId: string;
  pollSecret: string;
  expiresAt: number;
  /** Adresse für den QR-Code: `<Ursprung>/koppeln#r=<Anfrage>&pk=<Einmal-Schlüssel>` – der Teil nach `#` geht nie an einen Server. */
  link: string;
  keys: KeyPair;
}

export const pairingLink = (requestId: string, pk: string) => `${linkOrigin(isTauri, { origin: apiOrigin })}/koppeln#r=${requestId}&pk=${pk}`;

export async function startPairing(): Promise<PairingRequest> {
  const keys = generateKeyPair();
  const pk = toBase64Url(keys.publicKey);
  const r = await api<{ requestId: string; pollSecret: string; expiresAt: number }>('POST', '/api/pairing', { publicKey: pk });
  return { ...r, link: pairingLink(r.requestId, pk), keys };
}

export type PairPoll = { status: 'pending' | 'approved' | 'expired' } | { status: 'scanned'; code: string };

/** Stand der Anfrage; bei `scanned` mit dem Abgleichscode, der auch auf dem bestätigenden Gerät steht. */
export async function pollPairing(req: PairingRequest): Promise<PairPoll> {
  const res = await fetch(`${apiOrigin}/api/pairing/${encodeURIComponent(req.requestId)}`, { headers: { 'X-Poll-Secret': req.pollSecret } });
  if (res.status === 404) return { status: 'expired' };
  if (!res.ok) throw new ApiError(res.status, `Server: ${res.status}`);
  const j = (await res.json()) as { status: string; approverKey?: string };
  if (j.status === 'scanned' && j.approverKey) return { status: 'scanned', code: await pairingCode(req.keys.publicKey, fromBase64Url(j.approverKey)) };
  return { status: j.status === 'approved' ? 'approved' : j.status === 'expired' || j.status === 'claimed' ? 'expired' : 'pending' };
}

/** Bestätigt: Sitzung (Cookie bzw. Bearer-Token) und Konto-Schlüssel abholen, Gerät entsperren. */
export async function claimPairing(req: PairingRequest): Promise<void> {
  const res = await fetch(`${apiOrigin}/api/auth/pairing/claim`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: req.requestId, pollSecret: req.pollSecret }),
  });
  if (!res.ok) throw new ApiError(res.status, 'Die Kopplung ist abgelaufen oder schon benutzt.');
  const token = res.headers.get('set-auth-token');
  if (token) await storeToken(token);
  const { userId, sealedAmk } = (await res.json()) as { userId: string; sealedAmk: string };
  const amk = await openSealed(req.keys.privateKey, fromBase64Url(sealedAmk), `pairing:${req.requestId}`);
  await unlockWithAmk(userId, amk);
  // Die Anmeldung kam an der Anmelde-Bibliothek vorbei: Sitzung neu laden lassen.
  authClient.$store.notify('$sessionSignal');
  await refreshKeyState();
}

// ---- Seite des bestätigenden Geräts ----------------------------------------------------------------------------------------

/** Liest `…/koppeln#r=<Anfrage>&pk=<Schlüssel>` (oder nur den Teil nach `#`). */
export function parsePairingLink(text: string): { requestId: string; pk: string } | null {
  const hash = text.includes('#') ? text.slice(text.indexOf('#') + 1) : text;
  const p = new URLSearchParams(hash.trim());
  const requestId = p.get('r') ?? '';
  const pk = p.get('pk') ?? '';
  return /^[A-Za-z0-9_-]{16,64}$/.test(requestId) && /^[A-Za-z0-9_-]{43}$/.test(pk) ? { requestId, pk } : null;
}

export interface Approval {
  device: { userAgent: string | null; place: string | null };
  /** Zweistelliger Abgleichscode: muss auf dem neuen Gerät genauso stehen. */
  code: string;
  approve(): Promise<void>;
}

/**
 * Anfrage ansehen und als gescannt melden. Der Einmal-Schlüssel aus dem QR-Code (nicht vom Server!) ist der, für den der
 * Konto-Schlüssel versiegelt wird – schiebt der Server einen anderen unter, bricht das hier ab.
 */
export async function beginApproval(link: { requestId: string; pk: string }): Promise<Approval> {
  const base = `/api/pairing/${encodeURIComponent(link.requestId)}`;
  const info = await api<{ publicKey: string; userAgent: string | null; place: string | null }>('GET', `${base}/info`);
  if (info.publicKey !== link.pk) throw new Error('Der QR-Code passt nicht zur Anfrage des Servers. Abgebrochen.');
  const mine = generateKeyPair();
  await api('POST', `${base}/scan`, { approverKey: toBase64Url(mine.publicKey) });
  const devicePk = fromBase64Url(link.pk);
  return {
    device: { userAgent: info.userAgent, place: info.place },
    code: await pairingCode(devicePk, mine.publicKey),
    async approve() {
      const sealed = await seal(devicePk, await exportAmk(), `pairing:${link.requestId}`);
      await api('POST', `${base}/approve`, { sealedAmk: toBase64Url(sealed) });
    },
  };
}
