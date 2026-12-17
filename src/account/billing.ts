import { useEffect, useState } from 'react';
import { api } from './client';

/** Antwort von `GET /api/billing`. */
export interface BillingInfo {
  plan: string | null;
  status: 'none' | 'active' | 'trialing' | 'past_due' | 'canceled' | 'ended';
  /** Gilt das Abo (oder der Beta-Zugang) gerade? */
  active: boolean;
  provider: string;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  endedAt: number | null;
  checkoutAvailable: boolean;
  portalAvailable: boolean;
}

export const SUBSCRIPTION_HINT = 'Zum Teilen und Syncen eigener Notizen brauchst du ein Abo. In Bereiche, zu denen du eingeladen bist, kannst du ohne Abo mitarbeiten.';

const day = (ms: number) => new Date(ms).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });

/** „Beta-Zugang“, „Aktiv bis …“, „Kein Abo“ … */
export function describeBilling(b: BillingInfo): string {
  if (b.provider === 'beta' && b.active) return 'Beta-Zugang';
  if (b.status === 'none') return 'Kein Abo';
  if (b.status === 'ended') return b.endedAt ? `Abgelaufen am ${day(b.endedAt)}` : 'Abgelaufen';
  if (b.status === 'past_due') return 'Zahlung offen';
  if (b.status === 'canceled') return b.currentPeriodEnd && b.active ? `Gekündigt, aktiv bis ${day(b.currentPeriodEnd)}` : 'Abgelaufen';
  if (b.status === 'trialing') return b.currentPeriodEnd ? `Testzeit bis ${day(b.currentPeriodEnd)}` : 'Testzeit';
  return b.currentPeriodEnd ? `Aktiv bis ${day(b.currentPeriodEnd)}` : 'Aktiv';
}

export const fetchBilling = () => api<BillingInfo>('GET', '/api/billing');

/** Aufruf, der zum Anbieter weiterleitet (Checkout oder Kundenportal). Wirft `ApiError` (501, solange es keinen Anbieter gibt). */
/** Preise (entschieden): 3 € im Monat, im Jahr 30 € – also zehn Monate zahlen, zwölf nutzen. Beim Zahlungsanbieter gleich anlegen. */
export const PRICES = { monthly: 3, yearly: 30 } as const;
export type Plan = keyof typeof PRICES;

export async function openBillingPage(kind: 'checkout' | 'portal', plan: Plan = 'monthly'): Promise<void> {
  const { url } = await api<{ url: string }>('POST', `/api/billing/${kind}`, kind === 'checkout' ? { plan } : {});
  location.assign(url);
}

/**
 * Abo des angemeldeten Kontos. `null` = noch unbekannt oder nicht erreichbar – dann blockiert die Oberfläche nichts,
 * entscheiden tut ohnehin der Server.
 */
export function useBilling(userId: string | undefined): BillingInfo | null {
  const [info, setInfo] = useState<BillingInfo | null>(null);
  useEffect(() => {
    if (!userId) return setInfo(null);
    let live = true;
    fetchBilling().then(
      (b) => live && setInfo(b),
      () => live && setInfo(null),
    );
    return () => {
      live = false;
    };
  }, [userId]);
  return info;
}
