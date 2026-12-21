import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { passkey } from '@better-auth/passkey';
import { bearer, emailOTP } from 'better-auth/plugins';
import type { Env } from './env';
import { createMailer } from './mail';
import { claimAppLogin, coarseDevice, startAppLogin } from './appLogin';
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

/**
 * Hat die Anfrage wirklich Inhalt? `req.body !== null` reicht nicht: Cloudflare liefert auch bei einem leeren POST einen (leeren) Stream.
 * Liest höchstens den ersten Block einer Kopie; die Anfrage selbst bleibt lesbar.
 */
async function hasContent(req: Request): Promise<boolean> {
  if (req.body === null) return false;
  const reader = req.clone().body!.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return false;
      if (value.byteLength > 0) return true;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/**
 * Schutz gegen fremde Seiten für schreibende eigene Routen (Better Auth prüft seine eigenen selbst):
 * - mit Cookie muss der Origin bekannt sein (Bearer ohne Cookie, wie in der App, braucht keinen);
 * - Inhalte nur als JSON (ein Formular oder `text/plain` ohne Preflight geht so nicht durch); ohne Inhalt, z. B. beim Ticket, ist kein Content-Type nötig.
 * Der Webhook des Zahlungsanbieters hat weder Origin noch Cookie und prüft die Signatur.
 */
export async function guardCustomRoute(req: Request, env: Pick<Env, 'ALLOW_LOCAL_ORIGINS' | 'BETTER_AUTH_URL'>): Promise<Response | null> {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return null;
  const path = new URL(req.url).pathname;
  if (/^\/api\/billing\/webhook\//.test(path)) return null;
  if (req.headers.get('Cookie')) {
    const origin = req.headers.get('Origin');
    if (!origin || !originAllowed(origin, env)) return new Response('Ungültiger Ursprung', { status: 403 });
  }
  if (!/^application\/json\b/i.test(req.headers.get('Content-Type') ?? '') && (await hasContent(req))) return new Response('Nur JSON erlaubt', { status: 415 });
  return null;
}

/**
 * WebAuthn-Einstellungen für die Anmelde-Passkeys (Plugin `@better-auth/passkey`, nicht zu verwechseln mit den Entsperr-Passkeys in passkeys.ts).
 * rpID = Hostname der öffentlichen Adresse (Produktion `notes.maltee.dev`, lokal `localhost`); ohne `BETTER_AUTH_URL` gilt die Produktion.
 * origin: genau die Seite, von der aus angemeldet wird (feste Liste, nie aus der Anfrage abgeleitet). Lokal ist das `BETTER_AUTH_URL`
 * (z. B. http://localhost:5190); `*.localhost`-Ursprünge (zweites simuliertes Gerät) passen nicht zur rpID `localhost` und gehen hier nicht.
 */
export function passkeyConfig(env: Pick<Env, 'BETTER_AUTH_URL'>): { rpID: string; origin: string[] } {
  let base = PROD_ORIGIN;
  try {
    if (env.BETTER_AUTH_URL) base = new URL(env.BETTER_AUTH_URL).origin;
  } catch {
    /* ungültige Adresse: Produktion */
  }
  const url = new URL(base);
  return { rpID: url.hostname, origin: [base] };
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

/**
 * Anmeldung der Desktop-App über den System-Browser (Ablauf und Sicherheit: appLogin.ts). Als Plugin, damit Better Auth die Sitzung
 * wie bei jeder Anmeldung ausstellt: `set-auth-token` (Bearer) für die App. Bestätigen läuft über die eigene Route `/api/app-login/approve`.
 */
function appLogin(env: Env) {
  const wrap = (e: unknown): never => {
    if (e instanceof HttpError) throw new APIError(e.status === 429 ? 'TOO_MANY_REQUESTS' : 'BAD_REQUEST', { message: e.message });
    throw e;
  };
  return {
    id: 'app-login',
    endpoints: {
      appLoginStart: createAuthEndpoint('/app-login/start', { method: 'POST' }, async (ctx) => {
        const body = (ctx.body ?? {}) as { challenge?: unknown };
        try {
          // Woher die Anfrage kommt, sieht die Person später auf der Bestätigungsseite (gegen untergeschobene Anfragen).
          const req = ctx.request as (Request & { cf?: { country?: string } }) | undefined;
          const info = { device: coarseDevice(req?.headers.get('user-agent')), country: req?.cf?.country ?? null };
          return ctx.json(await startAppLogin(d1Db(env.DB), body.challenge, info));
        } catch (e) {
          return wrap(e);
        }
      }),
      appLoginClaim: createAuthEndpoint('/app-login/claim', { method: 'POST' }, async (ctx) => {
        const body = (ctx.body ?? {}) as { requestId?: unknown; code?: unknown; verifier?: unknown };
        let userId: string;
        try {
          userId = (await claimAppLogin(d1Db(env.DB), body.requestId, body.code, body.verifier)).userId;
        } catch (e) {
          return wrap(e);
        }
        const user = await ctx.context.internalAdapter.findUserById(userId);
        if (!user) throw new APIError('BAD_REQUEST', { message: 'Die Anmeldung ist abgelaufen oder ungültig. Bitte in der App neu starten.' });
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ userId: user.id });
      }),
    },
  } satisfies BetterAuthPlugin;
}

/**
 * Mail an das Konto, sobald ein Anmelde-Passkey angelegt wurde (ein Passkey überlebt „andere Sitzungen beenden“ und den E-Mail-Wechsel,
 * ein Angreifer mit einer gestohlenen Sitzung könnte sich so dauerhaft eintragen). Nicht abwarten, Fehler nur protokollieren.
 */
function passkeyNotice(mailer: ReturnType<typeof createMailer>, waitUntil?: (p: Promise<unknown>) => void) {
  return {
    id: 'passkey-notice',
    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === '/passkey/verify-registration',
          handler: createAuthMiddleware(async (ctx) => {
            const r = ctx.context.returned as { userId?: unknown } | Error | undefined;
            if (!r || r instanceof Error || isAPIError(r) || typeof (r as { userId?: unknown }).userId !== 'string') return;
            const user = await ctx.context.internalAdapter.findUserById((r as { userId: string }).userId);
            if (!user?.email) return;
            const job = mailer.sendPasskeyAdded(user.email, Date.now()).catch((e) => console.error('Mail:', e));
            if (waitUntil) waitUntil(job);
            else await job;
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * Better Auth legt nach einer Anmeldung über einen Anbieter dessen Zugriffs-, Aktualisierungs- und ID-Token in der Tabelle `account` ab
 * (Stand 1.7.30: keine Option, das abzuschalten; `encryptOAuthTokens` verschlüsselt nur). Mitschrift ruft nie eine Schnittstelle des Anbieters
 * auf, die Token wären totes Gewicht (und bei einem Datenleck ein Schlüssel zum Konto beim Anbieter). Darum werden sie beim Anlegen und
 * Aktualisieren der Verknüpfung verworfen; gespeichert bleiben nur Anbieter und Kennung der Person dort.
 */
export const NO_PROVIDER_TOKENS = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null } as const;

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
    // Eine Sitzung gilt nur 10 Minuten nach dem Anmelden als „frisch“ (Standard wäre 24 Stunden). Frisch verlangt Better Auth u. a. beim
    // Hinzufügen eines Anmelde-Passkeys: Eine gestohlene ältere Sitzung kann sich so keinen dauerhaften Zugang eintragen.
    session: { freshAge: 10 * 60 },
    // Keine „vertrauten“ Anbieter: verknüpft wird nur, wenn der Anbieter die Adresse selbst als bestätigt meldet (sonst Kontoübernahme,
    // z. B. über einen fremden Azure-Mandanten mit frei gesetzter E-Mail). Stand better-auth 1.7.30:
    // - Google/Apple: `email_verified` des ID-Tokens.
    // - GitHub: `verified` aus /user/emails für genau diese Adresse (sonst false).
    // - Microsoft: `email_verified`-Claim, fehlt er, zählt `verified_primary_email`/`verified_secondary_email`, sonst false.
    //   Microsoft-Anmeldung klappt also nur, wenn der Mandant diese Claims liefert; sonst wird sie abgelehnt (gewollt).
    account: { accountLinking: { enabled: true, trustedProviders: [] } },
    databaseHooks: {
      account: {
        create: { before: async () => ({ data: { ...NO_PROVIDER_TOKENS } }) },
        update: { before: async () => ({ data: { ...NO_PROVIDER_TOKENS } }) },
      },
      user: {
        create: {
          // Neue Konten nur mit bestätigter Adresse (E-Mail-Code setzt `emailVerified` immer): sonst könnte jemand ein Konto
          // mit fremder Adresse vorab anlegen und dessen Schlüssel/Daten belegen.
          before: async (user) => (user.emailVerified === true ? undefined : false),
        },
        update: {
          // Nach einem E-Mail-Wechsel alle anderen Sitzungen beenden (eine gestohlene Sitzung soll das Konto nicht umbinden und behalten).
          after: async (user, ctx) => {
            if (!user || ctx?.path !== '/email-otp/change-email') return;
            const keep = ctx.context.session?.session.token;
            const all = await ctx.context.internalAdapter.listSessions(String(user.id));
            const others = all.map((s) => s.token).filter((t) => t !== keep);
            if (others.length) await ctx.context.internalAdapter.deleteSessions(others);
          },
        },
      },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        // E-Mail-Adresse ändern in zwei Schritten, beide mit Code (Mengenbegrenzung wie beim Anmelden, siehe otpLimit.ts):
        // 1. Code an die AKTUELLE Adresse (`send-verification-otp` mit `type: 'email-verification'`), 2. mit diesem Code `request-email-change`
        // (schickt den Code an die neue Adresse), 3. `change-email`. Ohne Schritt 1 könnte eine gestohlene Sitzung das Konto auf eine
        // fremde Adresse umbinden und die Person aussperren.
        changeEmail: { enabled: true, verifyCurrentEmail: true },
        async sendVerificationOTP({ email, otp, type }) {
          // Auf Workers nicht auf den Versand warten (kürzere Antwortzeit, kein Rückschluss auf bekannte Adressen).
          const job = mailer.sendOtp(email, otp, type === 'email-verification' ? 'current-email' : type === 'change-email' ? 'new-email' : 'sign-in');
          if (waitUntil) waitUntil(job.catch((e) => console.error('Mail:', e)));
          else await job;
        },
      }),
      // Tauri: Token statt Cookie (`set-auth-token` in der Antwort, danach `Authorization: Bearer`).
      bearer(),
      devicePairing(env),
      appLogin(env),
      passkeyNotice(mailer, waitUntil),
      // Anmelden mit Passkey (nur Web; die App kann kein WebAuthn). Eigene Tabelle `passkey` (Migration 0014), getrennt von `passkey_wrap`.
      passkey({
        ...passkeyConfig(env),
        rpName: 'Mitschrift',
        // Auffindbare Passkeys (ohne vorherige Eingabe der Adresse) und immer mit Gerätesperre (Biometrie/PIN) – sonst genügt der Besitz des Geräts.
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        // Neue Passkeys nur mit bestehender, frischer Sitzung (Standard, hier ausdrücklich): kein Konto-Anlegen und kein Hinzufügen zu fremden Konten.
        registration: { requireSession: true },
      }),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(env: Env, waitUntil?: (p: Promise<unknown>) => void) {
  return betterAuth(authOptions(env, waitUntil));
}
