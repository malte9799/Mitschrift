import type { Db } from '../spaces';

export type SubStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'ended';

export interface Subscription {
  user_id: string;
  provider: string;
  provider_customer_id: string | null;
  provider_subscription_id: string | null;
  plan: string;
  status: SubStatus;
  current_period_end: number | null;
  cancel_at_period_end: number;
  ended_at: number | null;
  updated_at: number;
}

/**
 * Gilt das Abo (oder der Beta-Zugang) jetzt? Aktiv/Testzeit: ja. Gekündigt: bis zum Ende der bezahlten Laufzeit.
 * Zahlungsverzug und beendet: nein. Ein Beta-Zugang hat kein Laufzeitende und zählt wie „aktiv“.
 */
export function isEntitled(sub: Pick<Subscription, 'status' | 'current_period_end'> | null | undefined, now = Date.now()): boolean {
  if (!sub) return false;
  if (sub.status === 'active' || sub.status === 'trialing') return true;
  if (sub.status === 'canceled') return sub.current_period_end != null && now < sub.current_period_end;
  return false;
}

export async function getSubscription(db: Db, userId: string): Promise<Subscription | null> {
  return (await db.all<Subscription>('SELECT * FROM subscription WHERE user_id = ?', userId))[0] ?? null;
}

/** Hat der Nutzer ein gültiges Abo? */
export async function entitlement(db: Db, userId: string, now = Date.now()): Promise<boolean> {
  return isEntitled(await getSubscription(db, userId), now);
}

/** Hat der Besitzer dieses Bereichs ein gültiges Abo? (Speicher und Schreibrecht eines Bereichs hängen am Besitzer.) Unbekannter Bereich: ja. */
export async function spaceEntitled(db: Db, spaceId: string, now = Date.now()): Promise<boolean> {
  const rows = await db.all<Partial<Subscription> & { owner_id: string }>(
    'SELECT s.owner_id, sub.status, sub.current_period_end FROM space s LEFT JOIN subscription sub ON sub.user_id = s.owner_id WHERE s.id = ?',
    spaceId,
  );
  if (!rows[0]) return true;
  return isEntitled(rows[0].status ? { status: rows[0].status, current_period_end: rows[0].current_period_end ?? null } : null, now);
}

/** Kurzzeit-Zwischenspeicher für die Prüfung je Bereich, damit nicht jedes Update D1 fragt. Bei Fehlern der Abfrage gilt „erlaubt“. */
export class EntitlementCache {
  private map = new Map<string, { ok: boolean; at: number }>();
  private inflight = new Map<string, Promise<boolean>>();
  constructor(
    private load: (spaceId: string) => Promise<boolean>,
    private ttlMs = 60_000,
    private clock: () => number = Date.now,
  ) {}

  async get(spaceId: string): Promise<boolean> {
    const hit = this.map.get(spaceId);
    const now = this.clock();
    if (hit && now - hit.at < this.ttlMs) return hit.ok;
    // Gleichzeitige Nachrichten teilen sich eine Abfrage (und behalten ihre Reihenfolge).
    let p = this.inflight.get(spaceId);
    if (!p) {
      p = this.load(spaceId).then(
        (ok) => (this.map.set(spaceId, { ok, at: now }), ok),
        (e) => {
          console.warn('Abo-Prüfung fehlgeschlagen, erlaube vorerst', e);
          return hit?.ok ?? true;
        },
      );
      this.inflight.set(spaceId, p);
      void p.finally(() => this.inflight.delete(spaceId));
    }
    return p;
  }
}
