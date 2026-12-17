import type { Env } from '../env';
import { HttpError, type Db } from '../spaces';
import { applyEvent, type ApplyResult } from './events';
import { getSubscription, isEntitled, type Subscription } from './entitlement';
import { activeProvider, getProvider, type NormalizedEvent } from './provider';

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
    portalAvailable: !!sub && (getProvider(sub.provider, env)?.checkoutAvailable ?? false),
  };
}

/** Läuft schon ein Abo bei Polar (aktiv, Testzeit oder Zahlung offen)? Dann kein zweiter Checkout. */
const hasLiveSubscription = (sub: Subscription | null) => !!sub && sub.provider !== 'beta' && ['active', 'trialing', 'past_due'].includes(sub.status);

/** `POST /api/billing/checkout` `{plan}` → `{url}`; 501, solange es nur den Beta-Zugang gibt; 409, wenn schon ein Abo läuft. */
export async function billingCheckout(db: Db, env: Env, user: { id: string; email: string }, body: Record<string, unknown>, origin: string) {
  const plan = typeof body.plan === 'string' ? body.plan : 'monthly';
  if (!PLANS.has(plan)) throw new HttpError(400, 'Ungültiger Plan.');
  const provider = activeProvider(env);
  if (!provider.checkoutAvailable) return { url: await provider.createCheckout(user, plan, '') };
  if (hasLiveSubscription(await getSubscription(db, user.id))) throw new HttpError(409, 'Du hast bereits ein Abo. Ändern oder kündigen kannst du es im Kundenportal.', 'already_subscribed');
  // Rücksprung immer auf die öffentliche Adresse (BETTER_AUTH_URL), nicht auf die der Anfrage.
  const base = (env.BETTER_AUTH_URL || origin).replace(/\/+$/, '');
  return { url: await provider.createCheckout(user, plan, `${base}/?beta=sync&abo=ok`) };
}

/** `POST /api/billing/portal` → `{url}` (Kundenportal des Anbieters). Ohne Abo bei einem Anbieter: 404. */
export async function billingPortal(db: Db, env: Env, user: { id: string; email: string }) {
  const sub = await getSubscription(db, user.id);
  if (!activeProvider(env).checkoutAvailable) throw new HttpError(501, 'Noch kein Zahlungsanbieter.', 'no_provider');
  const provider = sub && sub.provider !== 'beta' ? getProvider(sub.provider, env) : undefined;
  if (!provider) throw new HttpError(404, 'Es gibt noch kein bezahltes Abo, das du verwalten könntest.', 'no_customer');
  return { url: await provider.portalUrl(user) };
}

/** Ein Ereignis, das den Zugang nicht gewährt? (Es soll einen laufenden Beta-Zugang nicht überschreiben.) */
const grants = (ev: NormalizedEvent, now: number) =>
  ev.type === 'ended' ? false : ev.type === 'canceled' ? (ev.currentPeriodEnd ?? 0) > now : ev.status === 'active' || ev.status === 'trialing' || ev.status === undefined;

/** `POST /api/billing/webhook/:provider` (ohne Anmeldung, die Signatur prüft der Anbieter-Adapter). Anbieter ohne Webhooks: 404. */
export async function billingWebhook(db: Db, name: string, req: Request, env: Partial<Env> = {}) {
  const provider = getProvider(name, env);
  if (!provider || !provider.acceptsWebhooks) throw new HttpError(404, 'Nicht gefunden');
  const ev = await provider.verifyWebhook(req);
  if (!ev) return { ok: true, ignored: true };
  // Unbekanntes Konto (z. B. gelöscht): quittieren und ignorieren, sonst wiederholt der Anbieter es.
  if (!(await db.all('SELECT 1 FROM "user" WHERE id = ?', ev.userId)).length) return { ok: true, ignored: true };
  // Ein bestehender Beta-Zugang zählt weiter, solange Polar nichts Gültiges meldet.
  const prev = await getSubscription(db, ev.userId);
  if (prev?.provider === 'beta' && isEntitled(prev) && !grants(ev, Date.now())) return { ok: true, ignored: true };
  const result: ApplyResult = await applyEvent(db, ev);
  console.log(`billing webhook ${ev.provider} ${result}`);
  return { ok: true, result };
}

/**
 * Beim Löschen des Kontos: laufendes Abo beim Anbieter beenden (Beta: nichts). Wirft, wenn der Anbieter es nicht kündigen kann,
 * und das Konto bleibt dann bestehen. Die Zeilen löscht `deleteAccountData`.
 */
export async function cancelUserSubscription(db: Db, userId: string, env: Partial<Env> = {}, resolve: typeof getProvider = getProvider): Promise<{ provider: string } | null> {
  const sub = await getSubscription(db, userId);
  if (!sub) return null;
  const provider = resolve(sub.provider, env);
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
