import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { bearer, emailOTP } from 'better-auth/plugins';
import type { Env } from './env';
import { createMailer } from './mail';
import { claimPairing } from './pairing';
import { claimGrant } from './unlock';
import { HttpError, d1Db } from './spaces';

export const PROD_ORIGIN = 'https://notes.maltee.dev';

/** Seiten, die die API mit Anmeldung aufrufen dürfen (CSRF-Prüfung von Better Auth und CORS nutzen dieselbe Liste). */
export function trustedOrigins(env: Pick<Env, 'ALLOW_LOCAL_ORIGINS' | 'BETTER_AUTH_URL'>): string[] {
  const list = [PROD_ORIGIN, ...(env.BETTER_AUTH_URL && /^https:\/\//.test(env.BETTER_AUTH_URL) ? [new URL(env.BETTER_AUTH_URL).origin] : []), 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];
  // `*.localhost` (z. B. geraet2.localhost): eigener Ursprung mit eigenem Speicher – so lassen sich lokal zwei Geräte simulieren.
  if (env.ALLOW_LOCAL_ORIGINS === '1') list.push('http://localhost:*', 'http://127.0.0.1:*', 'http://*.localhost:*');
  return list;
}

export function originAllowed(origin: string, env: Pick<Env, 'ALLOW_LOCAL_ORIGINS' | 'BETTER_AUTH_URL'>): boolean {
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

/**
 * Kopplung (QR): Das neue Gerät holt hier – einmal, mit seinem `pollSecret` – die Sitzung des bestätigenden Kontos ab.
 * Als Plugin, damit Better Auth die Sitzung wie bei jeder Anmeldung ausstellt: Cookie im Web, `set-auth-token` (Bearer) in der App.
 */
function devicePairing(env: Env) {
  return {
    id: 'device-pairing',
    endpoints: {
      claimPairing: createAuthEndpoint('/pairing/claim', { method: 'POST' }, async (ctx) => {
        const body = (ctx.body ?? {}) as { requestId?: unknown; pollSecret?: unknown };
        let claim;
        try {
          claim = await claimPairing(d1Db(env.DB), String(body.requestId ?? ''), String(body.pollSecret ?? ''));
        } catch (e) {
          if (e instanceof HttpError) throw new APIError(e.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', { message: e.message });
          throw e;
        }
        if (!claim) throw new APIError('CONFLICT', { message: 'Die Kopplung ist noch nicht bestätigt, abgelaufen oder schon abgeholt.' });
        const user = await ctx.context.internalAdapter.findUserById(claim.userId);
        if (!user) throw new APIError('NOT_FOUND', { message: 'Das Konto gibt es nicht mehr.' });
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ userId: user.id, sealedAmk: claim.sealedAmk });
      }),
      // QR-Angebot eines entsperrten Geräts: das neue Gerät (nicht angemeldet) holt Sitzung und versiegelten Konto-Schlüssel ab.
      claimOffer: createAuthEndpoint('/pairing/claim-offer', { method: 'POST' }, async (ctx) => {
        const body = (ctx.body ?? {}) as { offerId?: unknown; pollSecret?: unknown };
        let claim;
        try {
          claim = await claimGrant(d1Db(env.DB), String(body.offerId ?? ''), String(body.pollSecret ?? ''), 'offer');
        } catch (e) {
          if (e instanceof HttpError) throw new APIError(e.status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', { message: e.message });
          throw e;
        }
        if (!claim) throw new APIError('CONFLICT', { message: 'Das Angebot ist noch nicht bestätigt, abgelaufen oder schon abgeholt.' });
        const user = await ctx.context.internalAdapter.findUserById(claim.userId);
        if (!user) throw new APIError('NOT_FOUND', { message: 'Das Konto gibt es nicht mehr.' });
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ userId: user.id, sealedAmk: claim.sealedAmk });
      }),
    },
  } satisfies BetterAuthPlugin;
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
        // E-Mail-Adresse ändern: der Code geht an die neue Adresse (Anfrage mit Mengenbegrenzung wie beim Anmelden, siehe otpLimit.ts).
        changeEmail: { enabled: true },
        async sendVerificationOTP({ email, otp }) {
          // Auf Workers nicht auf den Versand warten (kürzere Antwortzeit, kein Rückschluss auf bekannte Adressen).
          const job = mailer.sendOtp(email, otp);
          if (waitUntil) waitUntil(job.catch((e) => console.error('Mail:', e)));
          else await job;
        },
      }),
      // Tauri: Token statt Cookie (`set-auth-token` in der Antwort, danach `Authorization: Bearer`).
      bearer(),
      devicePairing(env),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(env: Env, waitUntil?: (p: Promise<unknown>) => void) {
  return betterAuth(authOptions(env, waitUntil));
}
