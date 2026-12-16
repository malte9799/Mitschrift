import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { bearer, emailOTP } from 'better-auth/plugins';
import type { Env } from './env';
import { createMailer } from './mail';

export const PROD_ORIGIN = 'https://notes.maltee.dev';

/** Seiten, die die API mit Anmeldung aufrufen dürfen (CSRF-Prüfung von Better Auth und CORS nutzen dieselbe Liste). */
export function trustedOrigins(env: Pick<Env, 'ALLOW_LOCAL_ORIGINS'>): string[] {
  const list = [PROD_ORIGIN, 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];
  // `*.localhost` (z. B. geraet2.localhost): eigener Ursprung mit eigenem Speicher – so lassen sich lokal zwei Geräte simulieren.
  if (env.ALLOW_LOCAL_ORIGINS === '1') list.push('http://localhost:*', 'http://127.0.0.1:*', 'http://*.localhost:*');
  return list;
}

export function originAllowed(origin: string, env: Pick<Env, 'ALLOW_LOCAL_ORIGINS'>): boolean {
  return trustedOrigins(env).some((o) => {
    if (!o.includes('*')) return o === origin;
    const pattern = o.replace(/[.]/g, '\\.').replace(':*', ':\\d+').replace('//*\\.', '//[a-z0-9-]+\\.');
    return new RegExp(`^${pattern}$`).test(origin);
  });
}

/** Anbieter, deren Secrets gesetzt sind. */
export function enabledProviders(env: Env): string[] {
  const p: string[] = [];
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) p.push('google');
  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) p.push('apple');
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) p.push('github');
  if (env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) p.push('microsoft');
  return p;
}

export function authOptions(env: Env, waitUntil?: (p: Promise<unknown>) => void) {
  const mailer = createMailer(env);
  const socialProviders: NonNullable<BetterAuthOptions['socialProviders']> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) socialProviders.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
    socialProviders.apple = { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET, appBundleIdentifier: env.APPLE_APP_BUNDLE_IDENTIFIER };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) socialProviders.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  if (env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) {
    socialProviders.microsoft = { clientId: env.MICROSOFT_CLIENT_ID, clientSecret: env.MICROSOFT_CLIENT_SECRET };
  }
  return {
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: [...trustedOrigins(env), ...(socialProviders.apple ? ['https://appleid.apple.com'] : [])],
    socialProviders,
    account: { accountLinking: { enabled: true, trustedProviders: ['google', 'apple', 'github', 'microsoft'] } },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        async sendVerificationOTP({ email, otp }) {
          // Auf Workers nicht auf den Versand warten (kürzere Antwortzeit, kein Rückschluss auf bekannte Adressen).
          const job = mailer.sendOtp(email, otp);
          if (waitUntil) waitUntil(job.catch((e) => console.error('Mail:', e)));
          else await job;
        },
      }),
      // Tauri: Token statt Cookie (`set-auth-token` in der Antwort, danach `Authorization: Bearer`).
      bearer(),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(env: Env, waitUntil?: (p: Promise<unknown>) => void) {
  return betterAuth(authOptions(env, waitUntil));
}
