import type { Env } from '../env';
import { HttpError } from '../spaces';
import { polarProvider } from './polar';
import type { SubStatus } from './entitlement';

export interface BillingUser {
  id: string;
  email: string;
}

/** Was ein Zahlungsanbieter meldet, in einheitlicher Form (die Anbieter-Adapter übersetzen ihre Webhooks hierin). */
export interface NormalizedEvent {
  /** Ereignis-ID des Anbieters (für die Idempotenz). */
  id: string;
  provider: string;
  type: 'created' | 'updated' | 'canceled' | 'ended';
  /** Konto, dem das Abo gehört (beim Checkout als Referenz mitgegeben). */
  userId: string;
  /** Zeitpunkt des Ereignisses beim Anbieter (ms); ältere Ereignisse überschreiben keine neueren. */
  occurredAt: number;
  plan: string;
  /** Nur bei `created`/`updated`; `canceled` und `ended` bestimmen den Status selbst. */
  status?: SubStatus;
  customerId?: string;
  subscriptionId?: string;
  currentPeriodEnd?: number;
  cancelAtPeriodEnd?: boolean;
}

/**
 * Schnittstelle zu einem Zahlungsanbieter (Polar, Paddle, Stripe …). Der Rest des Servers kennt nur die Tabelle `subscription`.
 * `verifyWebhook` prüft die Signatur: bei ungültiger Anfrage `HttpError` werfen, bei gültiger, aber unwichtiger Meldung `null`.
 */
export interface BillingProvider {
  name: string;
  /** Kann man über diesen Anbieter ein Abo abschließen bzw. verwalten? (Beta: nein.) */
  checkoutAvailable: boolean;
  /** Nimmt der Anbieter Webhooks entgegen? Sonst antwortet `/api/billing/webhook/:provider` mit 404. */
  acceptsWebhooks: boolean;
  /** `successUrl`: wohin der Anbieter nach der Zahlung zurückleitet. */
  createCheckout(user: BillingUser, plan: string, successUrl: string): Promise<string>;
  portalUrl(user: BillingUser): Promise<string>;
  /**
   * Das Abo sofort beim Anbieter beenden (beim Löschen des Kontos), damit nichts weiter abgebucht wird. Wirft bei Fehlern;
   * dann bricht das Löschen ab, statt ein zahlendes Abo ohne Konto zu hinterlassen.
   */
  cancelSubscription(sub: { customerId: string | null; subscriptionId: string | null }): Promise<void>;
  verifyWebhook(req: Request): Promise<NormalizedEvent | null>;
}

/** Beta-Zugang: kein Geld, der Zugang wird von Hand vergeben (`server/scripts/grant.mjs`). */
export const betaProvider: BillingProvider = {
  name: 'beta',
  checkoutAvailable: false,
  acceptsWebhooks: false,
  async createCheckout() {
    throw new HttpError(501, 'Noch kein Zahlungsanbieter.', 'no_provider');
  },
  async portalUrl() {
    throw new HttpError(501, 'Noch kein Zahlungsanbieter.', 'no_provider');
  },
  async cancelSubscription() {
    // Beta-Zugang: kein Geld, kein Anbieter – nichts zu kündigen (die Zeile in `subscription` löscht das Löschen des Kontos).
  },
  async verifyWebhook() {
    throw new HttpError(404, 'Nicht gefunden');
  },
};

/** Anbieter nach Name. Polar braucht die Einstellungen aus `env`; ohne `POLAR_ACCESS_TOKEN` gibt es ihn nicht. */
export const getProvider = (name: string, env?: Partial<Env>): BillingProvider | undefined => {
  if (name === 'beta') return betaProvider;
  if (name === 'polar' && env?.POLAR_ACCESS_TOKEN) return polarProvider(env);
  return undefined;
};

/** Der Anbieter, über den neue Abos laufen: Polar, sobald `POLAR_ACCESS_TOKEN` gesetzt ist, sonst `beta` (kein Geld, Zugang von Hand). */
export const activeProvider = (env: Partial<Env>): BillingProvider => (env.POLAR_ACCESS_TOKEN ? polarProvider(env) : betaProvider);
