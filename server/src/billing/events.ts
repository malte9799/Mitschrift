import type { Db } from '../spaces';
import type { SubStatus } from './entitlement';
import type { NormalizedEvent } from './provider';

export type ApplyResult = 'applied' | 'duplicate' | 'stale';

/** Status, den ein Ereignis setzt. */
function statusOf(ev: NormalizedEvent): SubStatus {
  if (ev.type === 'ended') return 'ended';
  if (ev.type === 'canceled') return 'canceled';
  return ev.status ?? 'active';
}

/**
 * Wendet ein Anbieter-Ereignis auf `subscription` an.
 * - idempotent: dieselbe Ereignis-ID wirkt nur einmal (`duplicate`);
 * - Reihenfolge: ein Ereignis, das älter ist als der Stand der Zeile, wird verworfen (`stale`), aber als gesehen vermerkt.
 */
export async function applyEvent(db: Db, ev: NormalizedEvent, now = Date.now()): Promise<ApplyResult> {
  if ((await db.all('SELECT 1 FROM billing_event WHERE id = ?', ev.id)).length) return 'duplicate';
  const prev = (await db.all<{ updated_at: number }>('SELECT updated_at FROM subscription WHERE user_id = ?', ev.userId))[0];
  const record: [string, ...unknown[]] = ['INSERT INTO billing_event (id, provider, received_at) VALUES (?, ?, ?)', ev.id, ev.provider, now];
  if (prev && ev.occurredAt < prev.updated_at) {
    await db.batch([record]);
    return 'stale';
  }
  const status = statusOf(ev);
  const cancelAtEnd = ev.type === 'canceled' || ev.cancelAtPeriodEnd ? 1 : 0;
  const upsert: [string, ...unknown[]] = [
    `INSERT INTO subscription (user_id, provider, provider_customer_id, provider_subscription_id, plan, status, current_period_end, cancel_at_period_end, ended_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       provider = excluded.provider,
       provider_customer_id = COALESCE(excluded.provider_customer_id, subscription.provider_customer_id),
       provider_subscription_id = COALESCE(excluded.provider_subscription_id, subscription.provider_subscription_id),
       plan = excluded.plan,
       status = excluded.status,
       current_period_end = COALESCE(excluded.current_period_end, subscription.current_period_end),
       cancel_at_period_end = excluded.cancel_at_period_end,
       ended_at = excluded.ended_at,
       updated_at = excluded.updated_at
     WHERE excluded.updated_at >= subscription.updated_at`,
    ev.userId,
    ev.provider,
    ev.customerId ?? null,
    ev.subscriptionId ?? null,
    ev.plan,
    status,
    ev.currentPeriodEnd ?? null,
    cancelAtEnd,
    status === 'ended' ? ev.occurredAt : null,
    ev.occurredAt,
  ];
  try {
    // Ereignis vermerken und Zeile ändern als Einheit: bei einer doppelten ID (Wettlauf) bricht beides ab.
    await db.batch([record, upsert]);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(String(e instanceof Error ? e.message : e))) return 'duplicate';
    throw e;
  }
  return 'applied';
}
