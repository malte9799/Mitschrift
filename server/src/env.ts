import type { ShareDO } from './shareRoom';
import type { SpaceDO } from './space';
import type { UserDO } from './userChannel';

/** Bindings und Secrets des Workers (Secrets: `.dev.vars` lokal, `wrangler secret put` in Produktion). */
export interface Env {
  SPACE: DurableObjectNamespace<SpaceDO>;
  /** Ein Durable Object je Link-Freigabe (genau eine verschlüsselte Notiz). */
  SHARE: DurableObjectNamespace<ShareDO>;
  /** Ein kleines Durable Object je Nutzer: sagt dessen Geräten Bescheid (z. B. „neues Gerät möchte Zugriff“). */
  USER_CHANNEL: DurableObjectNamespace<UserDO>;
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  /** Optional: öffentliche Basis-Adresse (nötig für OAuth-Rückläufe in der Entwicklung, z. B. http://localhost:5190). */
  BETTER_AUTH_URL?: string;
  /** Ohne Schlüssel wird der Code nur in die Konsole geschrieben. */
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  /** `1`: Anfragen von localhost-Seiten (Vite-Entwicklung) zulassen. Nie in Produktion setzen. */
  ALLOW_LOCAL_ORIGINS?: string;
  /** Wie lange ein Bereich seine Abo-Prüfung zwischenspeichert (ms, Standard 60 000); nur für den Rauchtest kürzer. */
  BILLING_CACHE_MS?: string;
  /** Polar (Zahlungsanbieter): aktiv, sobald `POLAR_ACCESS_TOKEN` gesetzt ist. Beide Geheimnisse nur per `wrangler secret put`. */
  POLAR_ACCESS_TOKEN?: string;
  POLAR_WEBHOOK_SECRET?: string;
  /** `production` (Standard) oder `sandbox` (sandbox-api.polar.sh). Muss zu Token, Webhook-Geheimnis und Produkt-IDs passen. */
  POLAR_SERVER?: string;
  POLAR_PRODUCT_MONTHLY?: string;
  POLAR_PRODUCT_YEARLY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
  APPLE_APP_BUNDLE_IDENTIFIER?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
}
