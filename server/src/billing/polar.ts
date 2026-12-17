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
export const POLAR_API_VERSION = '2027-01';
const TOLERANCE_S = 5 * 60;

type PolarEnv = Pick<Env, 'POLAR_ACCESS_TOKEN' | 'POLAR_WEBHOOK_SECRET' | 'POLAR_SERVER' | 'POLAR_PRODUCT_MONTHLY' | 'POLAR_PRODUCT_YEARLY'>;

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
  if (!plan) return null;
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

export function polarProvider(env: PolarEnv): BillingProvider {
  const call = async (method: string, path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await fetch(baseUrl(env) + path, {
        method,
        headers: { Authorization: `Bearer ${env.POLAR_ACCESS_TOKEN}`, 'Polar-Version': POLAR_API_VERSION, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new HttpError(502, 'Der Zahlungsanbieter ist gerade nicht erreichbar.');
    }
    return res;
  };

  return {
    name: 'polar',
    checkoutAvailable: true,
    acceptsWebhooks: true,

    async createCheckout(user: BillingUser, plan: string, successUrl: string) {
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
      if (!sub.subscriptionId) return; // nie bezahlt: nichts zu beenden
      const res = await call('DELETE', `/v1/subscriptions/${encodeURIComponent(sub.subscriptionId)}`);
      // 404: gibt es nicht mehr; 409: schon beendet. Beides heißt, dass nichts mehr abgebucht wird.
      if (res.ok || res.status === 404 || res.status === 409) return;
      throw new HttpError(502, 'Das Abo konnte beim Zahlungsanbieter nicht gekündigt werden. Das Konto wurde nicht gelöscht, bitte versuche es später noch einmal.');
    },

    async verifyWebhook(req: Request) {
      if (!env.POLAR_WEBHOOK_SECRET) throw new HttpError(404, 'Nicht gefunden');
      const body = await req.text();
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
