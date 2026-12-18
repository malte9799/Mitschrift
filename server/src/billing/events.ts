import type { Db } from '../spaces';
import { isEntitled, type SubStatus } from './entitlement';
import type { NormalizedEvent } from './provider';

/** Aktueller Stand eines Abos beim Anbieter (`null`: unbekannt oder gehört einem anderen Konto). Wirft bei Ausfall des Anbieters. */
export type CurrentState = (subscriptionId: string, userId: string) => Promise<NormalizedEvent | null>;

export type ApplyResult = 'applied' | 'duplicate' | 'stale' | 'foreign';

/** Ein Ereignis, das den Zugang gewährt? (Beendet nie; gekündigt nur mit Restlaufzeit; sonst aktiv/Testzeit.) */
export const grantsAccess = (ev: NormalizedEvent, now: number): boolean =>
  ev.type === 'ended' ? false : ev.type === 'canceled' ? (ev.currentPeriodEnd ?? 0) > now : ev.status === 'active' || ev.status === 'trialing' || ev.status === undefined;

/** Status, den ein Ereignis setzt. */
function statusOf(ev: NormalizedEvent): SubStatus {
  if (ev.type === 'ended') return 'ended';
  if (ev.type === 'canceled') return 'canceled';
  return ev.status ?? 'active';
}

/**
 * Wendet ein Anbieter-Ereignis auf `subscription` an.
 * - idempotent: dieselbe Ereignis-ID wirkt nur einmal (`duplicate`);
 * - Reihenfolge: ein Ereignis, das älter ist als der Stand der Zeile, wird verworfen (`stale`), aber als gesehen vermerkt;
 * - Abo-Wechsel: die Zeile gehört zu genau einem Abo (`provider_subscription_id`). Ein Ereignis zu einem anderen Abo (z. B. das Ende
 *   des gekündigten Abos A nach dem Kauf von B) darf die Zeile nie herabstufen: es wird verworfen (`foreign`, vermerkt). Übernehmen darf ein
 *   fremdes Abo die Zeile nur, wenn es Zugang gewährt:
 *   · Stand aktiv/Testzeit: nur als neu angelegtes Abo (`created`), nie durch ein verspätetes Ereignis eines alten Abos;
 *   · jeder andere Stand (gekündigt mit Restlaufzeit, Verzug, beendet): durch jedes gewährende Ereignis. Bei einem nicht berechtigten Stand
 *     darf das Ereignis aber nicht älter sein als das Ende bzw. der letzte Stand der Zeile, sonst könnte ein verspätetes Ereignis eines
 *     alten Abos den Zugang nach dem Ende des neueren wiederherstellen. Ist das Ereignis dafür zu alt (mehrdeutig), fragt `current` den Anbieter:
 *     nur ein dort aktives Abo dieses Kontos übernimmt, mit dem Stand des Anbieters und `now` als Zeitstempel. Bei einem noch laufenden, gekündigten Stand gilt die Zeitprüfung
 *     nicht (das neue Abo kann älter sein als die Kündigung des alten); `updated_at` bleibt dabei monoton.
 * - Gleichzeitigkeit: Das Schreiben gilt nur, wenn die Zeile noch zu dem Abo gehört, das beim Lesen galt (`provider_subscription_id`). Zwei
 *   gleichzeitige Webhooks überschreiben sich so nicht auf Grundlage eines veralteten Stands; wer verliert, gilt als `stale` (vermerkt).
 */
export async function applyEvent(db: Db, ev: NormalizedEvent, now = Date.now(), current?: CurrentState): Promise<ApplyResult> {
  if ((await db.all('SELECT 1 FROM billing_event WHERE id = ?', ev.id)).length) return 'duplicate';
  const prev = (
    await db.all<{ updated_at: number; provider_subscription_id: string | null; status: SubStatus; current_period_end: number | null; ended_at: number | null }>(
      'SELECT updated_at, provider_subscription_id, status, current_period_end, ended_at FROM subscription WHERE user_id = ?',
      ev.userId,
    )
  )[0];
  const record: [string, ...unknown[]] = ['INSERT INTO billing_event (id, provider, received_at) VALUES (?, ?, ?)', ev.id, ev.provider, now];
  const seen = async (result: ApplyResult): Promise<ApplyResult> => {
    try {
      await db.batch([record]);
    } catch (e) {
      if (/UNIQUE|constraint/i.test(String(e instanceof Error ? e.message : e))) return 'duplicate';
      throw e;
    }
    return result;
  };
  const foreign = !!prev?.provider_subscription_id && !!ev.subscriptionId && prev.provider_subscription_id !== ev.subscriptionId;
  let takeover = false;
  if (foreign && prev && grantsAccess(ev, now)) {
    if (prev.status === 'active' || prev.status === 'trialing') takeover = ev.type === 'created';
    else if (isEntitled(prev, now)) takeover = true; // gekündigt, läuft noch
    else if (ev.occurredAt >= prev.updated_at && ev.occurredAt >= (prev.ended_at ?? 0)) takeover = true;
    else if (current && ev.subscriptionId) {
      // Mehrdeutig: ein älteres Ereignis eines fremden Abos kann ein verspätet zugestelltes neues Abo oder ein veralteter Wiederholer des alten
      // sein. Der Anbieter entscheidet; scheitert die Abfrage, wirft sie (der Anbieter stellt den Webhook später erneut zu).
      const cur = await current(ev.subscriptionId, ev.userId);
      if (cur && cur.userId === ev.userId && grantsAccess(cur, now)) {
        ev = { ...cur, id: ev.id, occurredAt: now };
        takeover = true;
      }
    }
  }
  if (foreign && !takeover) return seen('foreign');
  if (!takeover && prev && ev.occurredAt < prev.updated_at) return seen('stale');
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
       updated_at = ${takeover ? 'MAX(excluded.updated_at, subscription.updated_at)' : 'excluded.updated_at'}
     WHERE subscription.provider_subscription_id IS ?${takeover ? '' : ' AND excluded.updated_at >= subscription.updated_at'}
     RETURNING user_id`,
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
    prev?.provider_subscription_id ?? null,
  ];
  // Erst die Zeile, dann der Vermerk: scheitert der Vermerk, wiederholt der Anbieter das Ereignis, und das Anwenden ist idempotent.
  // `RETURNING` zeigt, ob die Zeile wirklich geändert wurde (0 Zeilen: ein gleichzeitiges Ereignis war schneller).
  const changed = await db.all(...upsert);
  return seen(changed.length ? 'applied' : 'stale');
}
