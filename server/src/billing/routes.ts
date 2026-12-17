import type { Env } from '../env';
import { HttpError, type Db } from '../spaces';
import { applyEvent } from './events';
import { getSubscription, isEntitled } from './entitlement';
import { activeProvider, getProvider } from './provider';

const PLANS = new Set(['monthly', 'yearly']);

/** `GET /api/billing`: eigener Plan und Stand, und ob ein Abschluss möglich ist. */
export async function billingInfo(db: Db, env: Env, userId: string, now = Date.now()) {
  const sub = await getSubscription(db, userId);
  const provider = activeProvider(env);
  return {
    plan: sub?.plan ?? null,
    status: sub?.status ?? 'none',
    active: isEntitled(sub, now),
    provider: sub?.provider ?? provider.name,
    currentPeriodEnd: sub?.current_period_end ?? null,
    cancelAtPeriodEnd: !!sub?.cancel_at_period_end,
    endedAt: sub?.ended_at ?? null,
    checkoutAvailable: provider.checkoutAvailable,
    // Verwalten geht nur über den Anbieter, bei dem das Abo läuft.
    portalAvailable: !!sub && (getProvider(sub.provider)?.checkoutAvailable ?? false),
  };
}

/** `POST /api/billing/checkout` `{plan}` → `{url}`; 501, solange es nur den Beta-Zugang gibt. */
export async function billingCheckout(env: Env, user: { id: string; email: string }, body: Record<string, unknown>, origin: string) {
  const plan = typeof body.plan === 'string' ? body.plan : 'monthly';
  if (!PLANS.has(plan)) throw new HttpError(400, 'Ungültiger Plan.');
  return { url: await activeProvider(env).createCheckout(user, plan, `${origin}/`) };
}

/** `POST /api/billing/portal` → `{url}` (Kundenportal des Anbieters). */
export async function billingPortal(db: Db, env: Env, user: { id: string; email: string }) {
  const sub = await getSubscription(db, user.id);
  const provider = (sub && getProvider(sub.provider)) || activeProvider(env);
  return { url: await provider.portalUrl(user) };
}

/** `POST /api/billing/webhook/:provider` (ohne Anmeldung, die Signatur prüft der Anbieter-Adapter). Anbieter ohne Webhooks: 404. */
export async function billingWebhook(db: Db, name: string, req: Request) {
  const provider = getProvider(name);
  if (!provider || !provider.acceptsWebhooks) throw new HttpError(404, 'Nicht gefunden');
  const ev = await provider.verifyWebhook(req);
  if (!ev) return { ok: true, ignored: true };
  return { ok: true, result: await applyEvent(db, ev) };
}

/**
 * Beim Löschen des Kontos: laufendes Abo beim Anbieter beenden (Beta: nichts). Wirft, wenn der Anbieter es nicht kündigen kann,
 * und das Konto bleibt dann bestehen. Die Zeilen löscht `deleteAccountData`.
 */
export async function cancelUserSubscription(db: Db, userId: string, resolve: typeof getProvider = getProvider): Promise<{ provider: string } | null> {
  const sub = await getSubscription(db, userId);
  if (!sub) return null;
  const provider = resolve(sub.provider);
  // Unbekannter Anbieter mit Abo-ID: lieber abbrechen, als weiter abzubuchen.
  if (!provider) {
    if (sub.provider_subscription_id) throw new HttpError(502, 'Das Abo läuft bei einem Anbieter, der nicht erreichbar ist. Bitte kündige es dort zuerst.');
    return { provider: sub.provider };
  }
  try {
    await provider.cancelSubscription({ customerId: sub.provider_customer_id, subscriptionId: sub.provider_subscription_id });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, 'Das Abo konnte beim Zahlungsanbieter nicht gekündigt werden. Das Konto wurde nicht gelöscht, bitte versuche es später noch einmal.');
  }
  return { provider: provider.name };
}
