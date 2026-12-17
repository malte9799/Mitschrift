import { useEffect, useState, useSyncExternalStore } from 'react';
import { isTauri } from '@/platform';
import { openExternal } from '@/platform/openExternal';
import { api } from './client';
import { takeCheckoutReturn } from './checkoutReturn';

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
  // App: Zahlung im System-Browser (nie im Webview, dort fehlen Passwort-Manager und Apple Pay); danach Stand bei Fokus neu laden.
  if (isTauri) {
    if (kind === 'checkout') setCheckoutReturn('waiting');
    await openExternal(url);
    return;
  }
  location.assign(url);
}

/** Rückkehr vom Checkout (`?abo=ok`): wartet, bis der Webhook das Abo freigeschaltet hat. `late` = nach ~30 s noch nicht. */
export type CheckoutReturn = 'waiting' | 'done' | 'late' | null;
const POLL_MS = 2000;
const POLL_MAX_MS = 30_000;

let checkoutReturn: CheckoutReturn = null;
const listeners = new Set<() => void>();
const setCheckoutReturn = (v: CheckoutReturn) => {
  checkoutReturn = v;
  listeners.forEach((l) => l());
};

if (typeof location !== 'undefined') {
  const { found, rest } = takeCheckoutReturn(location.search);
  if (found) {
    checkoutReturn = 'waiting';
    try {
      history.replaceState(history.state, '', location.pathname + rest + location.hash);
    } catch {
      /* Adresse bleibt, wie sie ist */
    }
  }
}

/** Stand der Rückkehr vom Checkout (`null`, wenn man nicht von dort kommt). */
export const useCheckoutReturn = (): CheckoutReturn =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => checkoutReturn,
    () => null,
  );

/**
 * Abo des angemeldeten Kontos. `null` = noch unbekannt oder nicht erreichbar – dann blockiert die Oberfläche nichts,
 * entscheiden tut ohnehin der Server. Nach der Rückkehr vom Checkout wird bis zu 30 s nachgefragt, bis der Webhook angekommen ist.
 */
export function useBilling(userId: string | undefined): BillingInfo | null {
  const [info, setInfo] = useState<BillingInfo | null>(null);
  useEffect(() => {
    if (!userId) return setInfo(null);
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let started = Date.now();
    const load = () =>
      fetchBilling().then(
        (b) => {
          if (!live) return;
          setInfo(b);
          if (checkoutReturn !== 'waiting') return;
          if (b.active) setCheckoutReturn('done');
          else if (Date.now() - started >= POLL_MAX_MS) setCheckoutReturn('late');
          else timer = setTimeout(load, POLL_MS);
        },
        () => {
          if (!live) return;
          setInfo(null);
          if (checkoutReturn === 'waiting') timer = setTimeout(load, POLL_MS);
        },
      );
    void load();
    // App: der Checkout läuft im System-Browser. Kommt das Fenster zurück in den Vordergrund, Stand neu abfragen.
    const onFocus = () => {
      if (!live) return;
      if (checkoutReturn === 'late') setCheckoutReturn('waiting');
      clearTimeout(timer);
      started = Date.now();
      void load();
    };
    if (isTauri) window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      clearTimeout(timer);
      if (isTauri) window.removeEventListener('focus', onFocus);
    };
  }, [userId]);
  return info;
}
