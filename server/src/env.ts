import type { SpaceDO } from './space';
import type { UserDO } from './userChannel';

/** Bindings und Secrets des Workers (Secrets: `.dev.vars` lokal, `wrangler secret put` in Produktion). */
export interface Env {
  SPACE: DurableObjectNamespace<SpaceDO>;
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
