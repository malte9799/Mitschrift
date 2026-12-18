import type { Env } from '../env';
import { HttpError } from '../spaces';
import type { SubStatus } from './entitlement';
import type { BillingProvider, BillingUser, NormalizedEvent } from './provider';

/**
 * Polar (Merchant of Record). Ohne SDK, nur `fetch` und WebCrypto.
 * Doku: https://polar.sh/docs/api-reference/checkouts/create-session, …/customer-sessions, …/subscriptions/revoke,
 * https://polar.sh/docs/integrate/webhooks/delivery (Signatur), https://polar.sh/docs/api-reference/versioning.
 */

/** API-Version, gegen die Aufrufe und der Webhook-Endpunkt festgenagelt sind (im Polar-Dashboard gleich einstellen). */
export const POLAR_API_VERSION = '2026-10';
const TOLERANCE_S = 5 * 60;

type PolarEnv = Pick<Env, 'POLAR_ACCESS_TOKEN' | 'POLAR_WEBHOOK_SECRET' | 'POLAR_SERVER' | 'POLAR_PRODUCT_MONTHLY' | 'POLAR_PRODUCT_YEARLY'>;

/** Zeitlimit je Aufruf bei Polar (sonst hängt ein Worker-Aufruf bis zum Plattform-Limit). */
const TIMEOUT_MS = 10_000;
/** Größere Webhook-Bodys werden vor der Prüfung der Signatur abgewiesen (Polar-Ereignisse sind wenige KB groß). */
export const MAX_WEBHOOK_BYTES = 1_000_000;

/** Nur diese beiden Werte sind gültig; alles andere (Tippfehler, leer) würde sonst still gegen die Produktion laufen. */
const validServer = (env: PolarEnv) => env.POLAR_SERVER === 'production' || env.POLAR_SERVER === 'sandbox';
let warnedServer = false;
/** Ist Polar nutzbar eingerichtet (gültiger `POLAR_SERVER`)? Sonst gilt Polar als nicht vorhanden. */
export function polarConfigured(env: PolarEnv): boolean {
  if (validServer(env)) return true;
  if (!warnedServer) {
    warnedServer = true;
    console.error('Polar: POLAR_SERVER muss „production“ oder „sandbox“ sein; Polar bleibt ausgeschaltet.');
  }
  return false;
}

const baseUrl = (env: PolarEnv) => (env.POLAR_SERVER === 'sandbox' ? 'https://sandbox-api.polar.sh' : 'https://api.polar.sh');

const enc = new TextEncoder();
const fromB64 = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/**
 * Mögliche HMAC-Schlüssel zum Geheimnis `whsec_…`. Endpunkte ab dem 8. 9. 2026: Standard Webhooks, der Teil nach `whsec_` ist Base64.
 * Ältere: die UTF-8-Bytes des ganzen Strings. Wir probieren beide (wie das Polar-SDK); die Prüfung bleibt eindeutig, weil nur ein Schlüssel passt.
 */
function secretKeys(secret: string): BufferSource[] {
  const keys: BufferSource[] = [];
  try {
    keys.push(fromB64(secret.startsWith('whsec_') ? secret.slice(6) : secret));
  } catch {
    /* kein gültiges Base64 */
  }
  keys.push(enc.encode(secret));
  return keys;
}

/** Prüft `webhook-signature` (`v1,<base64 HMAC-SHA256 über "id.timestamp.body">`, mehrere durch Leerzeichen) und die Zeit (±5 Minuten). */
export async function verifySignature(secret: string, headers: Headers, body: string, nowMs = Date.now()): Promise<boolean> {
  const id = headers.get('webhook-id');
  const ts = headers.get('webhook-timestamp');
  const sigs = headers.get('webhook-signature');
  if (!id || !ts || !sigs || !/^\d{1,12}$/.test(ts)) return false;
  if (Math.abs(nowMs / 1000 - Number(ts)) > TOLERANCE_S) return false;
  const data = enc.encode(`${id}.${ts}.${body}`);
  const candidates = sigs.split(' ').flatMap((p) => {
    const [v, b64] = p.split(',');
    if (v !== 'v1' || !b64) return [];
    try {
      return [fromB64(b64)];
    } catch {
      return [];
    }
  });
  for (const raw of secretKeys(secret)) {
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    for (const sig of candidates) if (await crypto.subtle.verify('HMAC', key, sig, data)) return true; // zeitkonstanter Vergleich
  }
  return false;
}

interface PolarSubscription {
  id?: string;
  status?: string;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
  ended_at?: string | null;
  modified_at?: string | null;
  created_at?: string | null;
  customer_id?: string;
  product_id?: string;
  customer?: { id?: string; external_id?: string | null } | null;
}

const ms = (s: string | null | undefined): number | undefined => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) ? t : undefined;
};

/** Polar-Status → unser Status. `incomplete*` (noch nicht bezahlt) liefert `null`: ignorieren. */
function mapStatus(s: PolarSubscription): { type: NormalizedEvent['type']; status?: SubStatus } | null {
  switch (s.status) {
    case 'active':
      return { type: 'updated', status: 'active' };
    case 'trialing':
      return { type: 'updated', status: 'trialing' };
    // `paused` speichern wir als `past_due` (nicht berechtigt); `subscription.resumed` setzt wieder `active`. Kein neuer Status, daher keine Migration.
    case 'past_due':
    case 'paused':
    case 'trial_ended':
      return { type: 'updated', status: 'past_due' };
    case 'canceled':
    case 'unpaid':
      return { type: 'ended' };
    default:
      return null;
  }
}

/** Polar-Ereignis (Format „raw“) → `NormalizedEvent`; `null` = unwichtig oder unbekanntes Konto/Produkt. */
export function normalizePolarEvent(webhookId: string, payload: { type?: string; timestamp?: string; data?: PolarSubscription }, env: PolarEnv): NormalizedEvent | null {
  const type = payload.type ?? '';
  const sub = payload.data;
  if (!type.startsWith('subscription.') || !sub || typeof sub !== 'object') return null;
  const userId = sub.customer?.external_id;
  if (!userId) return null;
  const plan = sub.product_id === env.POLAR_PRODUCT_MONTHLY ? 'monthly' : sub.product_id === env.POLAR_PRODUCT_YEARLY ? 'yearly' : null;
  if (!plan) {
    // Nicht still verwerfen: ein falsch eingetragenes Produkt hieße sonst, dass zahlende Kunden nie freigeschaltet werden.
    console.warn(`Polar: Webhook ${webhookId} (${type}) mit unbekannter Produkt-ID ${String(sub.product_id)} ignoriert.`);
    return null;
  }
  let mapped = mapStatus(sub);
  // `revoked` und ein gesetztes `ended_at` beenden sofort, was auch immer der Status sagt.
  if (type === 'subscription.revoked' || sub.ended_at) mapped = { type: 'ended' };
  if (!mapped) return null;
  const occurredAt = ms(sub.modified_at) ?? ms(payload.timestamp) ?? Date.now();
  const cancelAtPeriodEnd = !!sub.cancel_at_period_end;
  return {
    id: webhookId,
    provider: 'polar',
    // Gekündigt zum Laufzeitende: weiter aktiv bis `current_period_end` (gilt als `canceled`, solange die Laufzeit nicht um ist).
    type: mapped.type === 'updated' && cancelAtPeriodEnd && mapped.status === 'active' ? 'canceled' : type === 'subscription.created' && mapped.type === 'updated' ? 'created' : mapped.type,
    userId,
    occurredAt,
    plan,
    status: mapped.status,
    customerId: sub.customer_id ?? sub.customer?.id,
    subscriptionId: sub.id,
    currentPeriodEnd: ms(sub.current_period_end),
    cancelAtPeriodEnd,
  };
}

/** Liest den Body und bricht mit 413 ab, sobald er das Limit übersteigt (auch ohne oder mit falschem `Content-Length`). */
async function readLimited(req: Request, max: number): Promise<string> {
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      throw new HttpError(413, 'Anfrage zu groß.');
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) (all.set(c, at), (at += c.byteLength));
  return new TextDecoder().decode(all);
}

export function polarProvider(env: PolarEnv, fetcher: typeof fetch = (...a) => fetch(...a)): BillingProvider {
  const call = async (method: string, path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetcher(baseUrl(env) + path, {
        method,
        headers: { Authorization: `Bearer ${env.POLAR_ACCESS_TOKEN}`, 'Polar-Version': POLAR_API_VERSION, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new HttpError(502, 'Der Zahlungsanbieter ist gerade nicht erreichbar.');
    }
    return res;
  };

  const available = !!(env.POLAR_ACCESS_TOKEN && env.POLAR_WEBHOOK_SECRET && env.POLAR_PRODUCT_MONTHLY && env.POLAR_PRODUCT_YEARLY);
  return {
    name: 'polar',
    // Nur mit allem, was ein Abschluss braucht: Token (sonst gäbe es den Anbieter nicht), Webhook-Geheimnis und beide Produkte.
    checkoutAvailable: available,
    acceptsWebhooks: true,

    async createCheckout(user: BillingUser, plan: string, successUrl: string) {
      if (!available) throw new HttpError(501, 'Der Zahlungsanbieter ist nicht vollständig eingerichtet.', 'no_provider');
      const product = plan === 'yearly' ? env.POLAR_PRODUCT_YEARLY : env.POLAR_PRODUCT_MONTHLY;
      if (!product) throw new HttpError(501, 'Dieser Plan ist nicht eingerichtet.', 'no_provider');
      const res = await call('POST', '/v1/checkouts/', { products: [product], external_customer_id: user.id, customer_email: user.email, success_url: successUrl });
      const out = res.ok ? ((await res.json().catch(() => null)) as { url?: string } | null) : null;
      if (!out?.url) throw new HttpError(502, 'Der Zahlungsanbieter hat den Checkout nicht angelegt. Bitte versuche es später noch einmal.');
      return out.url;
    },

    async portalUrl(user: BillingUser) {
      const res = await call('POST', '/v1/customer-sessions/', { external_customer_id: user.id });
      if (res.status === 404 || res.status === 422) throw new HttpError(404, 'Beim Zahlungsanbieter gibt es noch kein Kundenkonto für dich.', 'no_customer');
      const out = res.ok ? ((await res.json().catch(() => null)) as { customer_portal_url?: string } | null) : null;
      if (!out?.customer_portal_url) throw new HttpError(502, 'Das Kundenportal ist gerade nicht erreichbar.');
      return out.customer_portal_url;
    },

    async cancelSubscription(sub) {
      const fail = () => new HttpError(502, 'Das Abo konnte beim Zahlungsanbieter nicht gekündigt werden. Das Konto wurde nicht gelöscht, bitte versuche es später noch einmal.');
      // Ein Konto, von dem Polar nichts kennt (keine Zeile, keine Kunden-ID): Ausfälle bei Polar sollen das Löschen nicht blockieren.
      const unknownToPolar = !sub.subscriptionId && !sub.customerId;
      const revoke = async (id: string) => {
        const res = await call('DELETE', `/v1/subscriptions/${encodeURIComponent(id)}`);
        if (res.ok) return;
        // 404/410: gibt es nicht mehr; 409/422: schon beendet bzw. nicht mehr widerrufbar. Beides heißt, dass nichts mehr abgebucht wird.
        if ([404, 409, 410, 422].includes(res.status)) return;
        // 403 mit „schon gekündigt/beendet“ im Text ebenso; jedes andere 403 (fehlende Rechte) bleibt ein Fehler.
        if (res.status === 403 && /already|cancel|ended|revoked/i.test(await res.text().catch(() => ''))) return;
        // Blockieren: 5xx, 429 und alles, was nicht eindeutig „erledigt“ heißt (z. B. 401: Token ungültig, das Abo läuft dann weiter).
        throw fail();
      };
      const revoked = new Set<string>();
      if (sub.subscriptionId) {
        await revoke(sub.subscriptionId);
        revoked.add(sub.subscriptionId);
      }
      // Alle weiteren laufenden Abos des Kontos (auch ohne eigene Zeile, falls der Webhook nie ankam), gefunden über die externe Kunden-ID.
      let items: { id?: string }[] = [];
      try {
        const list = await call('GET', `/v1/subscriptions/?external_customer_id=${encodeURIComponent(sub.userId)}&active=true&limit=100`);
        if (list.ok) items = ((await list.json().catch(() => null)) as { items?: { id?: string }[] } | null)?.items ?? [];
        else if (list.status !== 404 && list.status !== 422) throw fail();
      } catch (e) {
        if (!unknownToPolar) throw e;
        console.warn('Polar: Abos nicht abgefragt, Konto ohne Polar-Daten; Löschen läuft weiter.');
      }
      // Ein gefundenes laufendes Abo, das sich nicht widerrufen lässt, blockiert immer.
      for (const it of items) if (it.id && !revoked.has(it.id)) await revoke(it.id);
      // Kundenkonto (E-Mail-Adresse) bei Polar löschen. Ein Fehlschlag (auch 5xx oder Zeitüberschreitung) blockiert das Löschen nie:
      // die Abos sind schon beendet, es wird nur ein Protokolleintrag geschrieben.
      try {
        const del = await call('DELETE', `/v1/customers/external/${encodeURIComponent(sub.userId)}`);
        if (!del.ok && del.status !== 404) console.warn(`Polar: Kundenkonto nicht gelöscht (${del.status})`);
      } catch {
        console.warn('Polar: Kundenkonto nicht gelöscht (nicht erreichbar)');
      }
    },

    async currentState(subscriptionId, userId) {
      const res = await call('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
      if (res.status === 404) return null;
      const data = res.ok ? ((await res.json().catch(() => null)) as PolarSubscription | null) : null;
      // Ausfall oder unlesbare Antwort: 5xx, damit Polar den Webhook später erneut zustellt.
      if (!data) throw new HttpError(502, 'Der Zahlungsanbieter hat den Stand des Abos nicht geliefert.');
      if (data.customer?.external_id !== userId) return null;
      return normalizePolarEvent(`current:${subscriptionId}`, { type: 'subscription.updated', data }, env);
    },

    async verifyWebhook(req: Request) {
      if (!env.POLAR_WEBHOOK_SECRET) throw new HttpError(404, 'Nicht gefunden');
      const declared = Number(req.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_WEBHOOK_BYTES) throw new HttpError(413, 'Anfrage zu groß.');
      const body = await readLimited(req, MAX_WEBHOOK_BYTES);
      if (!(await verifySignature(env.POLAR_WEBHOOK_SECRET, req.headers, body))) throw new HttpError(403, 'Ungültige Signatur.');
      let payload: unknown;
      try {
        payload = JSON.parse(body);
      } catch {
        throw new HttpError(400, 'Ungültige Anfrage.');
      }
      return normalizePolarEvent(req.headers.get('webhook-id')!, (payload ?? {}) as Parameters<typeof normalizePolarEvent>[1], env);
    },
  };
}
