import { accountOverview, deletionPreview } from './account';
import { sharePage } from './sharePage';
import { billingCheckout, billingInfo, billingPortal, billingWebhook, cancelUserSubscription } from './billing/routes';
import { getAccountKeys, rewrapRecovery, setupAccountKeys, sharedPublicKey } from './accountKeys';
import { createAuth, enabledProviders, guardCustomRoute, originAllowed } from './auth';
import { clientIp } from './clientIp';
import { appLoginInfo, appLoginLimit, approveAppLogin } from './appLogin';
import { approvePairing, createPairing, pairingInfo, pollPairing, rateLimit, scanPairing } from './pairing';
import type { Env } from './env';
import { createMailer } from './mail';
import { runRetention, summaryLine } from './retention';
import { isBlockedOtpPath, isOtpSendRequest, isOtpVerifyRequest, limitOtpRequest, limitOtpVerify, otpTarget } from './otpLimit';
import { passkeyLimit } from './passkeyLimit';
import { SpaceDO } from './space';
import { ShareDO } from './shareRoom';
import { SHARE_ID, allowInviteMail, createShare, inviteMember, issueShareTicket, openShareTicket, shareIdsOfMember, listShareMembers, lookupInvitee, removeShareMember, requireLiveShare, revokeShare, rotateShare, sealMemberKey, setMemberRole as setShareMemberRole, setShareAccess, setShareTitle, shareIdsOfAccount, shareIdsOfSpace, sharedWithMe, sharedWithMeOne, verifyShareTicket } from './shares';
import { UserDO } from './userChannel';
import { euNamespace } from './jurisdiction';
import { addPasskey, deletePasskey, listPasskeys } from './passkeys';
import {
  approveGrant,
  claimGrant,
  consumeUserTicket,
  createOffer,
  createRequest,
  getGrant,
  issueUserTicket,
  joinOffer,
  listOpenRequests,
  pollGrant,
  rejectGrant,
  releaseRequest,
  respondRequest,
  revealNonce,
  submitNonce,
  grantOwner,
} from './unlock';
import {
  HttpError,
  acceptInvite,
  consumeTicket,
  createInvite,
  createSpace,
  d1Db,
  decodePathPart as decode,
  deleteAccountData,
  deleteSpaceRows,
  getMember,
  getMemberKeys,
  grantMemberKeys,
  issueTicket,
  leaveSpace,
  listMembers,
  ownedSpaceIds,
  putOwnKey,
  removeMember,
  requireRole,
  rotateSpaceKey,
  setMemberRole,
  setSpaceName,
  throwIfGone,
  userSpaces,
  type Db,
} from './spaces';

export { SpaceDO, UserDO, ShareDO };

/** Alle Durable Objects der Bereiche liegen in der EU (Datenresidenz); die Jurisdiktion steckt in der ID. */
export const spaceStub = (env: Pick<Env, 'SPACE' | 'ALLOW_LOCAL_ORIGINS'>, spaceId: string) => {
  const ns = euNamespace(env.SPACE, env);
  return ns.get(ns.idFromName(spaceId));
};

/** Link-Freigabe: ein Durable Object je Freigabe, ebenfalls in der EU. */
export const shareStub = (env: Pick<Env, 'SHARE' | 'ALLOW_LOCAL_ORIGINS'>, shareId: string) => {
  const ns = euNamespace(env.SHARE, env);
  return ns.get(ns.idFromName(shareId));
};

/** Nutzer-Kanal: ein Durable Object je Konto, ebenfalls in der EU. */
export const userStub = (env: Pick<Env, 'USER_CHANNEL' | 'ALLOW_LOCAL_ORIGINS'>, userId: string) => {
  const ns = euNamespace(env.USER_CHANNEL, env);
  return ns.get(ns.idFromName(userId));
};

/** Den Geräten eines Kontos Bescheid sagen (ohne Geheimnisse, nur „es gibt etwas Neues“). Fehler sind egal: es gibt auch das Abfragen. */
const notifyUser = (env: Env, ctx: ExecutionContext, userId: string, op: 'request' | 'joined' | 'resolved', id: string) =>
  ctx.waitUntil(Promise.resolve(userStub(env, userId).notify({ t: 'unlock', op, id })).catch(() => undefined));

const clientPlace = (req: Request) => {
  const cf = (req as Request & { cf?: { city?: string; country?: string } }).cf;
  return [cf?.city, cf?.country].filter(Boolean).join(', ');
};

const SPACE_ID = /^[A-Za-z0-9_-]{22,64}$/;

/** CORS nur für bekannte Seiten (Web-App, Tauri); die Web-App läuft normalerweise im selben Origin. */
function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin');
  if (!origin || !originAllowed(origin, env)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Poll-Secret',
    'Access-Control-Expose-Headers': 'set-auth-token',
    Vary: 'Origin',
  };
}

function withCors(res: Response, cors: Record<string, string>): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const text = (message: string, status: number) => new Response(message, { status });

async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const v = await req.json();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function handle(req: Request, env: Env, ctx: ExecutionContext, cors: Record<string, string>): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const db: Db = d1Db(env.DB);

  if (path === '/api/auth-config' && req.method === 'GET') return json({ emailOtp: true, providers: enabledProviders(env) });

  const auth = createAuth(env, (p) => ctx.waitUntil(p));
  if (path.startsWith('/api/auth/')) {
    // Ungenutzte Code-Pfade (Passwort-Rücksetzen u. a.) gar nicht erst an Better Auth geben.
    if (isBlockedOtpPath(req)) return text('Nicht gefunden', 404);
    if (isOtpSendRequest(req) || isOtpVerifyRequest(req)) {
      const body = (await readJson(req.clone())) as { email?: unknown; newEmail?: unknown };
      const ip = clientIp(req, env);
      const target = otpTarget(path, body);
      if (isOtpSendRequest(req)) await limitOtpRequest(db, target, ip);
      else await limitOtpVerify(db, target, ip);
    }
    // Anmelden mit Passkey (ohne Sitzung aufrufbar): je IP begrenzt, damit sich nicht beliebig Challenge-Zeilen anlegen und Credential-IDs durchprobieren lassen.
    const pk = passkeyLimit(req);
    if (pk) await rateLimit(db, `${pk.key}:${clientIp(req, env)}`, pk.max, pk.windowMs);
    const al = appLoginLimit(req);
    if (al) await rateLimit(db, `${al.key}:${clientIp(req, env)}`, al.max, al.windowMs);
    return auth.handler(req);
  }

  const blocked = await guardCustomRoute(req, env);
  if (blocked) return blocked;

  // WebSocket: Anmeldung über Einmal-Ticket (Browser können keine Header setzen).
  const ws = /^\/api\/spaces\/([^/]+)\/ws$/.exec(path);
  if (ws && SPACE_ID.test(ws[1])) {
    if (req.headers.get('Upgrade') !== 'websocket') return text('WebSocket erwartet', 426);
    const t = await consumeTicket(db, ws[1], url.searchParams.get('ticket') ?? '');
    if (!t) return text('Ticket ungültig oder abgelaufen', 401);
    return toSpace(env, ws[1], req, t.role, t.userId);
  }

  // Link-Freigaben (Besucher ohne Konto): Ticket holen (je IP begrenzt; hier wird Widerruf, Schreib-Geheimnis und Rolle geprüft),
  // dann mit dem Ticket Änderungen holen und den WebSocket öffnen. Der Schlüssel der Freigabe kommt hier nie an.
  const sh = /^\/api\/shares\/([^/]+)\/(ticket|updates|ws)$/.exec(path);
  if (sh) {
    const shareId = sh[1];
    if (!SHARE_ID.test(shareId)) return text('Nicht gefunden', 404);
    if (sh[2] === 'ticket' && req.method === 'POST') {
      const body = await readJson(req);
      let ownerUserId: string | undefined;
      let memberUserId: string | undefined;
      if (body.relay === true || body.member === true) {
        // Besitzer-Geräte (vermitteln zwischen Vault und Freigabe) und eingeladene Personen: mit Anmeldung, eigene Begrenzung je Konto.
        const u = (await auth.api.getSession({ headers: req.headers }))?.user;
        if (!u) return text('Bitte anmelden.', 401);
        if (body.relay === true) ownerUserId = u.id;
        else memberUserId = u.id;
        await rateLimit(db, `share-relay:${u.id}`, 200, 10 * 60 * 1000);
      } else await rateLimit(db, `share:${clientIp(req, env)}`, 40, 10 * 60 * 1000);
      const share = await requireLiveShare(db, shareId);
      const t = await issueShareTicket(db, env.BETTER_AUTH_SECRET, share, { writeSecret: body.writeSecret, ownerUserId, memberUserId, keyVersion: body.keyVersion });
      return json({ ticket: t.ticket, expiresAt: t.expiresAt, role: t.role, kind: share.kind });
    }
    if ((sh[2] === 'updates' && req.method === 'GET') || sh[2] === 'ws') {
      const ticket = await verifyShareTicket(env.BETTER_AUTH_SECRET, shareId, url.searchParams.get('ticket') ?? '');
      if (!ticket) return text('Ticket ungültig oder abgelaufen', 401);
      if (sh[2] === 'ws' && req.headers.get('Upgrade') !== 'websocket') return text('WebSocket erwartet', 426);
      const share = await requireLiveShare(db, shareId);
      // Das Ticket gilt nur für den Stand, in dem es ausgestellt wurde (Schlüssel-Version, Zugriffsart, Mitgliedschaft, Rotation).
      const open = await openShareTicket(db, share, ticket);
      if (!open) return text('Ticket ungültig oder abgelaufen', 401);
      const fwd = new Request(req);
      fwd.headers.delete('Cookie');
      fwd.headers.delete('Authorization');
      fwd.headers.set('x-share-role', open.role);
      fwd.headers.set('x-share-user', open.userId);
      fwd.headers.set('x-share-owner', open.owner ? '1' : '0');
      fwd.headers.set('x-owner-id', share.owner_id);
      fwd.headers.set('x-share-kind', share.kind);
      return shareStub(env, shareId).fetch(fwd);
    }
    return text('Nicht gefunden', 404);
  }

  // Webhook eines Zahlungsanbieters: ohne Anmeldung, geprüft wird die Signatur des Anbieters.
  const bw = /^\/api\/billing\/webhook\/([a-z0-9_-]{1,32})$/.exec(path);
  if (bw && req.method === 'POST') return json(await billingWebhook(db, bw[1], req, env));

  // Kopplung (ohne Anmeldung): neue Anfrage (je IP begrenzt) und Stand abfragen. Abholen übernimmt das Plugin `/api/auth/pairing/claim`.
  if (path === '/api/pairing' && req.method === 'POST') {
    await rateLimit(db, `pairing:${clientIp(req, env)}`, 10, 10 * 60 * 1000);
    return json(await createPairing(db, { publicKey: (await readJson(req)).publicKey, userAgent: req.headers.get('User-Agent'), place: clientPlace(req) }), 201);
  }
  const pp = /^\/api\/pairing\/([^/]+)$/.exec(path);
  if (pp && req.method === 'GET') return json(await pollPairing(db, decode(pp[1]), req.headers.get('X-Poll-Secret') ?? ''));

  // Nutzer-Kanal: Anmeldung über Einmal-Ticket, danach hängt das Gerät am Durable Object seines Kontos.
  if (path === '/api/user/ws') {
    if (req.headers.get('Upgrade') !== 'websocket') return text('WebSocket erwartet', 426);
    const uid = await consumeUserTicket(db, url.searchParams.get('ticket') ?? '');
    if (!uid) return text('Ticket ungültig oder abgelaufen', 401);
    const fwd = new Request(req);
    fwd.headers.delete('Cookie');
    fwd.headers.delete('Authorization');
    fwd.headers.set('x-user-channel', '1');
    return userStub(env, uid).fetch(fwd);
  }

  // Entsperren per QR-Angebot: das neue Gerät ist nicht angemeldet. Beitreten (je IP begrenzt) und Stand abfragen (mit Geheimnis).
  const ug = /^\/api\/unlock\/([^/]+)\/(join|poll|nonce)$/.exec(path);
  if (ug) {
    const gid = decode(ug[1]);
    if (ug[2] === 'join' && req.method === 'POST') {
      await rateLimit(db, `unlock-join:${clientIp(req, env)}`, 20, 10 * 60 * 1000);
      const joinBody = await readJson(req);
      const { userId: owner, ...r } = await joinOffer(db, gid, { publicKey: joinBody.publicKey, mac: joinBody.mac, userAgent: req.headers.get('User-Agent'), place: clientPlace(req) });
      // Das Konto des Angebots erfährt davon sofort.
      notifyUser(env, ctx, owner, 'joined', gid);
      return json(r);
    }
    if (ug[2] === 'nonce' && req.method === 'POST') {
      // Das anfragende Gerät nennt seinen Zufallswert (mit Geheimnis); das beantwortende erfährt es über den Kanal.
      await submitNonce(db, gid, req.headers.get('X-Poll-Secret') ?? '', (await readJson(req)).nonce);
      const owner = await grantOwner(db, gid);
      if (owner) notifyUser(env, ctx, owner, 'request', gid);
      return json({ ok: true });
    }
    if (ug[2] === 'poll' && req.method === 'GET') return json(await pollGrant(db, gid, req.headers.get('X-Poll-Secret') ?? ''));
  }

  const session = await auth.api.getSession({ headers: req.headers });
  const user = session?.user;
  if (!user) return text('Bitte anmelden.', 401);

  if (path === '/api/account' && req.method === 'DELETE') {
    // 1. Abo beim Anbieter beenden (scheitert das, bleibt alles, wie es ist), 2. Daten der eigenen Bereiche aus den Durable Objects,
    // 3. alle Zeilen in D1, 4. aus fremden Bereichen austragen (offene Verbindungen schließen, Besitzer-Geräte rotieren den Schlüssel).
    await cancelUserSubscription(db, user.id, env);
    const owned = await ownedSpaceIds(db, user.id);
    const joined = (await userSpaces(db, user.id)).filter((s) => !owned.includes(s.id)).map((s) => s.id);
    await Promise.all((await shareIdsOfAccount(db, user.id)).map((id) => shareStub(env, id).wipe()));
    const memberShares = await shareIdsOfMember(db, user.id);
    await Promise.all(owned.map((id) => spaceStub(env, id).wipe()));
    await deleteAccountData(db, user.id, user.email);
    ctx.waitUntil(
      Promise.allSettled([
        userStub(env, user.id).closeAll(),
        ...memberShares.map((id) => shareStub(env, id).kick(user.id)),
        ...joined.map(async (id) => {
          const stub = spaceStub(env, id);
          await stub.kick(user.id);
          await stub.notify('members');
        }),
      ]),
    );
    return json({ ok: true });
  }
  if (path === '/api/account/overview' && req.method === 'GET') {
    // Bereiche mit Mitgliedern; den belegten Platz liefern die Durable Objects der eigenen Bereiche (Besitzer zahlt den Speicher).
    const spaces = await accountOverview(db, user.id);
    const usage = await Promise.all(
      spaces.map(async (s) => {
        if (s.owner?.userId !== user.id) return null;
        try {
          return await spaceStub(env, s.id).usage();
        } catch {
          return null;
        }
      }),
    );
    const withUsage = spaces.map((s, i) => ({ ...s, usage: usage[i] }));
    return json({ spaces: withUsage, totalBytes: withUsage.reduce((n, s) => n + (s.usage?.bytes ?? 0), 0) });
  }
  if (path === '/api/account/deletion-preview' && req.method === 'GET') return json(await deletionPreview(db, user.id));

  // Abo: eigener Stand, Checkout und Kundenportal (solange es nur den Beta-Zugang gibt: 501).
  if (path === '/api/billing' && req.method === 'GET') return json(await billingInfo(db, env, user.id));
  if (path === '/api/billing/checkout' && req.method === 'POST') return json(await billingCheckout(db, env, user, await readJson(req), url.origin));
  if (path === '/api/billing/portal' && req.method === 'POST') return json(await billingPortal(db, env, user));

  // Nutzer-Kanal: Ticket holen.
  if (path === '/api/user/ticket' && req.method === 'POST') return json(await issueUserTicket(db, user.id));

  // Passkeys (WebAuthn PRF): nur die eigenen Zeilen.
  if (path === '/api/passkeys') {
    if (req.method === 'GET') return json({ passkeys: await listPasskeys(db, user.id) });
    if (req.method === 'POST') {
      await addPasskey(db, user.id, await readJson(req));
      return json({ ok: true }, 201);
    }
  }
  const pkc = /^\/api\/passkeys\/([^/]+)$/.exec(path);
  if (pkc && req.method === 'DELETE') {
    await deletePasskey(db, user.id, decode(pkc[1]));
    return json({ ok: true });
  }

  // Freigabe auf einem anderen Gerät (Phase 2b): alles an das Konto der Sitzung gebunden.
  if (path === '/api/unlock' && req.method === 'POST') {
    await rateLimit(db, `unlock:${user.id}`, 6, 10 * 60 * 1000);
    await rateLimit(db, `unlock-ip:${clientIp(req, env)}`, 20, 10 * 60 * 1000);
    const r = await createRequest(db, user.id, { publicKey: (await readJson(req)).publicKey, userAgent: req.headers.get('User-Agent'), place: clientPlace(req) });
    notifyUser(env, ctx, user.id, 'request', r.id);
    return json(r, 201);
  }
  if (path === '/api/unlock' && req.method === 'GET') return json({ requests: await listOpenRequests(db, user.id) });
  if (path === '/api/unlock/offers' && req.method === 'POST') {
    await rateLimit(db, `unlock-offer:${user.id}`, 10, 10 * 60 * 1000);
    return json(await createOffer(db, user.id, (await readJson(req)).approverKey), 201);
  }
  const ua = /^\/api\/unlock\/([^/]+)(?:\/(respond|reveal|release|approve|reject|claim))?$/.exec(path);
  if (ua) {
    const gid = decode(ua[1]);
    const act = ua[2];
    if (!act && req.method === 'GET') return json(await getGrant(db, gid, user.id));
    if (act && req.method === 'POST') {
      const body = await readJson(req);
      if (act === 'respond') {
        const r = await respondRequest(db, gid, user.id, body.approverKey, body.commit);
        // Die anderen Geräte blenden die übernommene Anfrage aus.
        notifyUser(env, ctx, user.id, 'request', gid);
        return json(r);
      }
      if (act === 'reveal') {
        await revealNonce(db, gid, user.id, body.approverKey, body.nonce);
        notifyUser(env, ctx, user.id, 'request', gid);
        return json({ ok: true });
      }
      if (act === 'release') {
        await releaseRequest(db, gid, user.id, body.approverKey);
        notifyUser(env, ctx, user.id, 'request', gid);
        return json({ ok: true });
      }
      if (act === 'approve') {
        await approveGrant(db, gid, user.id, { deviceKey: body.deviceKey, approverKey: body.approverKey, sealedAmk: body.sealedAmk });
        notifyUser(env, ctx, user.id, 'resolved', gid);
        return json({ ok: true });
      }
      if (act === 'reject') {
        await rejectGrant(db, gid, user.id);
        notifyUser(env, ctx, user.id, 'resolved', gid);
        return json({ ok: true });
      }
      if (act === 'claim') {
        // Gesperrtes Gerät holt den versiegelten Konto-Schlüssel ab (nur mit der Sitzung desselben Kontos und dem Geheimnis).
        const c = await claimGrant(db, gid, req.headers.get('X-Poll-Secret') ?? '', 'request', user.id);
        if (!c) throw new HttpError(409, 'Die Anfrage ist noch nicht bestätigt, abgelaufen oder schon abgeholt.');
        return json({ sealedAmk: c.sealedAmk });
      }
    }
  }

  // Konto-Schlüssel (Phase 2): nur Öffentliches und Verpacktes.
  if (path === '/api/account/keys') {
    if (req.method === 'GET') {
      const keys = await getAccountKeys(db, user.id);
      return keys ? json(keys) : json({ error: 'Noch keine Verschlüsselung eingerichtet.' }, 404);
    }
    if (req.method === 'PUT') return json(await setupAccountKeys(db, user.id, await readJson(req)).then(() => ({ ok: true })), 201);
  }
  if (path === '/api/account/keys/recovery' && req.method === 'PUT') {
    await rewrapRecovery(db, user.id, (await readJson(req)).wrappedAmkRecovery);
    return json({ ok: true });
  }
  const pk = /^\/api\/users\/([^/]+)\/public-key$/.exec(path);
  if (pk && req.method === 'GET') return json({ publicKey: await sharedPublicKey(db, user.id, decode(pk[1])) });

  if (path === '/api/spaces' && req.method === 'GET') return json({ spaces: await userSpaces(db, user.id) });
  if (path === '/api/spaces' && req.method === 'POST') {
    const body = await readJson(req);
    return json(await createSpace(db, user.id, { id: body.id, wrappedKey: body.wrappedKey, nameEnc: body.nameEnc }), 201);
  }

  if (path === '/api/invites/accept' && req.method === 'POST') {
    const body = await readJson(req);
    const r = await acceptInvite(db, user.id, String(body.token ?? ''), body.proof);
    // Besitzer-Geräte, die gerade online sind, sehen das neue wartende Mitglied sofort.
    if (r.status === 'pending_key') ctx.waitUntil(spaceStub(env, r.spaceId).notify('members'));
    return json(r);
  }

  // App-Anmeldung über den Browser: die angemeldete Person bestätigt (Cookie; guardCustomRoute prüft den Ursprung), Antwort ist der Einmal-Code.
  // Woher die Anfrage kam (grob), zur Anzeige vor dem Bestätigen.
  if (path === '/api/app-login/info' && req.method === 'GET') return json(await appLoginInfo(db, url.searchParams.get('r')));
  if (path === '/api/app-login/approve' && req.method === 'POST') {
    await rateLimit(db, `app-login-approve:${user.id}`, 10, 10 * 60 * 1000);
    return json(await approveAppLogin(db, (await readJson(req)).requestId, user.id));
  }

  // Kopplung (angemeldet): Anfrage ansehen, scannen, bestätigen.
  const pa = /^\/api\/pairing\/([^/]+)\/(info|scan|approve)$/.exec(path);
  if (pa) {
    const pid = decode(pa[1]);
    if (pa[2] === 'info' && req.method === 'GET') return json(await pairingInfo(db, pid));
    if (pa[2] === 'scan' && req.method === 'POST') return json(await scanPairing(db, pid, user.id, (await readJson(req)).approverKey));
    if (pa[2] === 'approve' && req.method === 'POST') {
      await approvePairing(db, pid, user.id, (await readJson(req)).sealedAmk);
      return json({ ok: true });
    }
  }

  // Teilen (je Notiz/Ordner, unabhängig vom Sync). Alles hier gehört dem Besitzer; eingeladene Personen holen sich nur ihre Liste.
  if (path === '/api/shares' && req.method === 'POST') {
    const b = await readJson(req);
    return json(await createShare(db, user.id, { id: b.id, kind: b.kind, access: b.access, writeHash: b.writeHash, titleEnc: b.titleEnc }), 201);
  }
  if (path === '/api/shares/lookup' && req.method === 'POST') {
    await rateLimit(db, `share-lookup:${user.id}`, 10, 10 * 60 * 1000);
    return json(await lookupInvitee(db, user.id, (await readJson(req)).email));
  }
  if (path === '/api/shares/shared-with-me' && req.method === 'GET') return json({ shares: await sharedWithMe(db, user.id) });
  const shm = /^\/api\/shares\/([^/]+)\/(mine|access|title|members|rotate)$/.exec(path);
  if (shm && SHARE_ID.test(shm[1])) {
    const sid = shm[1];
    if (shm[2] === 'mine' && req.method === 'GET') return json(await sharedWithMeOne(db, user.id, sid));
    if (shm[2] === 'access' && req.method === 'PUT') {
      const b = await readJson(req);
      const r = await setShareAccess(db, sid, user.id, { access: b.access, writeHash: b.writeHash });
      // Die offenen Verbindungen von Link-Besuchern gelten nur für den alten Zugriff; Mitglieder und der Besitzer bleiben (Rotation: `needs_rotation`).
      ctx.waitUntil(Promise.resolve(shareStub(env, sid).kickGuests()).catch(() => undefined));
      return json(r);
    }
    if (shm[2] === 'title' && req.method === 'PUT') {
      await setShareTitle(db, sid, user.id, (await readJson(req)).titleEnc);
      return json({ ok: true });
    }
    if (shm[2] === 'members' && req.method === 'GET') return json(await listShareMembers(db, sid, user.id));
    if (shm[2] === 'members' && req.method === 'POST') {
      await rateLimit(db, `share-invite:${user.id}`, 30, 60 * 60 * 1000);
      const b = await readJson(req);
      const r = await inviteMember(db, sid, user.id, { email: b.email, role: b.role, sealedKey: b.sealedKey, keyVersion: b.keyVersion });
      // Mail nur mit Mengenbegrenzung je Empfänger und Freigabe (auch nach Entfernen und erneutem Einladen); die Einladung gilt auch ohne Mail.
      if (r.notify && (await allowInviteMail(db, sid, r.email))) {
        const share = await requireLiveShare(db, sid);
        const mail = createMailer(env).sendShareInvite(r.email, { from: user.name || user.email.split('@')[0], kind: share.kind, accountExists: r.accountExists, shareId: sid, origin: url.origin });
        ctx.waitUntil(Promise.resolve(mail).catch(() => undefined));
      }
      // Ob es ein Konto gibt, weiß der Client aus dem Nachschlagen (mit eigener Begrenzung); hier kommt es nicht noch einmal.
      return json({ email: r.email, status: r.status }, 201);
    }
    if (shm[2] === 'rotate' && req.method === 'POST') {
      const b = await readJson(req);
      const r = await rotateShare(db, sid, user.id, { version: b.version, writeHash: b.writeHash, keys: b.keys, titleEnc: b.titleEnc });
      // Alte Verbindungen schließen und den Raum leeren: das Gerät des Besitzers füllt ihn mit dem neuen Schlüssel neu.
      await shareStub(env, sid).wipe();
      return json(r);
    }
  }
  const shk = /^\/api\/shares\/([^/]+)\/members\/([^/]+)(\/key|\/role)?$/.exec(path);
  if (shk && SHARE_ID.test(shk[1])) {
    const email = decode(shk[2]);
    if (shk[3] === '/key' && req.method === 'PUT') {
      const b = await readJson(req);
      await sealMemberKey(db, shk[1], user.id, email, b.sealedKey, b.keyVersion);
      return json({ ok: true });
    }
    if (shk[3] === '/role' && req.method === 'PUT') {
      const r = await setShareMemberRole(db, shk[1], user.id, email, (await readJson(req)).role);
      // Offene Verbindungen der Person bekommen die neue Rolle sofort (ein Betrachter schreibt nicht weiter).
      if (r.userId) await shareStub(env, shk[1]).setRole(r.userId, r.role);
      return json({ role: r.role });
    }
    if (!shk[3] && req.method === 'DELETE') {
      const r = await removeShareMember(db, shk[1], user.id, email);
      // Die Person fliegt raus; kannte sie den Schlüssel, bleibt auch sonst niemand außer dem Besitzer verbunden, bis rotiert wurde.
      const stub = shareStub(env, shk[1]);
      if (r.hadKey) await stub.kickOthers();
      else if (r.userId) await stub.kick(r.userId);
      return json({ hadKey: r.hadKey });
    }
  }
  // Freigabe beenden (nur Besitzer): erst in D1 (der Link ist sofort tot), dann Durable Object leeren und Verbindungen schließen.
  const shr = /^\/api\/shares\/([^/]+)$/.exec(path);
  if (shr && SHARE_ID.test(shr[1]) && req.method === 'DELETE') {
    await revokeShare(db, shr[1], user.id);
    await shareStub(env, shr[1]).wipe();
    return json({ ok: true });
  }

  const mk = /^\/api\/spaces\/([^/]+)\/members\/([^/]+)\/keys$/.exec(path);
  const rm = /^\/api\/spaces\/([^/]+)\/members\/([^/]+)$/.exec(path);
  if (rm && SPACE_ID.test(rm[1]) && req.method === 'DELETE') {
    const target = decode(rm[2]);
    const r = await removeMember(db, rm[1], user.id, target);
    // Offene Verbindungen des Entfernten sofort schließen; die übrigen Geräte erfahren von der Änderung.
    const stub = spaceStub(env, rm[1]);
    await stub.kick(target);
    ctx.waitUntil(stub.notify('members'));
    return json(r);
  }

  // Rolle ändern (Besitzer): die offenen Verbindungen des Mitglieds bekommen die neue Rolle sofort.
  const mr = /^\/api\/spaces\/([^/]+)\/members\/([^/]+)\/role$/.exec(path);
  if (mr && SPACE_ID.test(mr[1]) && req.method === 'PUT') {
    const target = decode(mr[2]);
    const r = await setMemberRole(db, mr[1], user.id, target, (await readJson(req)).role);
    const stub = spaceStub(env, mr[1]);
    await stub.setRole(target, r.role);
    ctx.waitUntil(Promise.resolve(stub.notify('members')).catch(() => undefined));
    return json(r);
  }

  // Bereich verlassen (Mitglied) oder löschen (Besitzer).
  const lv = /^\/api\/spaces\/([^/]+)\/leave$/.exec(path);
  if (lv && SPACE_ID.test(lv[1]) && req.method === 'POST') {
    const r = await leaveSpace(db, lv[1], user.id);
    const stub = spaceStub(env, lv[1]);
    await stub.kick(user.id);
    ctx.waitUntil(Promise.resolve(stub.notify('members')).catch(() => undefined));
    return json(r);
  }
  const sp = /^\/api\/spaces\/([^/]+)$/.exec(path);
  if (sp && SPACE_ID.test(sp[1]) && req.method === 'DELETE') {
    await requireRole(db, sp[1], user.id, 'owner');
    // Erst die Daten im Durable Object (schließt auch alle Verbindungen), dann die Zeilen in D1: ein Wiederholen nach einem Fehler bleibt möglich.
    await Promise.all((await shareIdsOfSpace(db, sp[1])).map((id) => shareStub(env, id).wipe()));
    await spaceStub(env, sp[1]).wipe();
    await deleteSpaceRows(db, sp[1], user.id);
    return json({ ok: true });
  }

  if (mk && SPACE_ID.test(mk[1]) && req.method === 'POST') {
    await grantMemberKeys(db, mk[1], user.id, decode(mk[2]), (await readJson(req)).keys);
    return json({ ok: true });
  }

  const m = /^\/api\/spaces\/([^/]+)\/(ticket|invites|me|updates|compact|members|keys|keys\/me|rotate|name)$/.exec(path);
  if (!m || !SPACE_ID.test(m[1])) return text('Nicht gefunden', 404);
  const [, spaceId, action] = m;

  if (action === 'ticket' && req.method === 'POST') return json(await issueTicket(db, spaceId, user.id));
  if (action === 'invites' && req.method === 'POST') {
    const body = await readJson(req);
    return json(await createInvite(db, spaceId, user.id, body.role as 'editor' | 'viewer', { encSecret: body.encSecret, keyVersion: body.keyVersion }), 201);
  }
  if (action === 'me' && req.method === 'GET') {
    // Auch Mitglieder, die noch auf ihren Schlüssel warten, dürfen ihren Stand erfragen.
    const me = await getMember(db, spaceId, user.id);
    if (!me) {
      await throwIfGone(db, spaceId);
      throw new HttpError(403, 'Kein Zugriff auf diesen Bereich.');
    }
    return json(me);
  }
  if (action === 'name' && req.method === 'PUT') {
    await setSpaceName(db, spaceId, user.id, (await readJson(req)).nameEnc);
    return json({ ok: true });
  }
  if (action === 'members' && req.method === 'GET') return json(await listMembers(db, spaceId, user.id));
  if (action === 'rotate' && req.method === 'POST') {
    const body = await readJson(req);
    const r = await rotateSpaceKey(db, spaceId, user.id, body.version, body.keys);
    // Alle Geräte holen sich die neue Version.
    ctx.waitUntil(spaceStub(env, spaceId).notify('keys'));
    return json(r);
  }
  if (action === 'keys' && req.method === 'GET') return json(await getMemberKeys(db, spaceId, user.id));
  if (action === 'keys/me' && req.method === 'PUT') {
    const body = await readJson(req);
    await putOwnKey(db, spaceId, user.id, body.version, body.wrapped);
    return json({ ok: true });
  }
  if (action === 'updates' && req.method === 'GET') return toSpace(env, spaceId, req, await requireRole(db, spaceId, user.id));
  if (action === 'compact' && req.method === 'POST') return toSpace(env, spaceId, req, await requireRole(db, spaceId, user.id, 'editor'));
  return text('Nicht gefunden', 404);
}

/** Anfrage an das Durable Object des Bereichs; die Rolle setzt allein der Worker. */
function toSpace(env: Env, spaceId: string, req: Request, role: string, userId = ''): Promise<Response> {
  const fwd = new Request(req);
  fwd.headers.delete('Cookie');
  fwd.headers.delete('Authorization');
  fwd.headers.set('x-space-role', role);
  fwd.headers.set('x-space-user', userId);
  fwd.headers.set('x-space-id', spaceId);
  return spaceStub(env, spaceId).fetch(fwd);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    if (url.pathname.startsWith('/s/') && (req.method === 'GET' || req.method === 'HEAD')) return sharePage(url);
    if (!url.pathname.startsWith('/api/')) return withCors(text('Nicht gefunden', 404), cors);
    try {
      return withCors(await handle(req, env, ctx, cors), cors);
    } catch (e) {
      if (e instanceof HttpError) return withCors(json({ error: e.message, message: e.message, code: e.code }, e.status), cors);
      console.error(e);
      return withCors(json({ error: 'Serverfehler' }, 500), cors);
    }
  },

  /** Täglicher Aufräum-Lauf (Cron Trigger in wrangler.toml, Beschreibung in src/retention.ts). */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const mailer = createMailer(env);
    ctx.waitUntil(
      runRetention(d1Db(env.DB), { wipeSpace: (id) => spaceStub(env, id).wipe(), wipeShare: (id) => shareStub(env, id).wipe(), warn: (to, at) => mailer.sendDeletionWarning(to, at) }).then(
        (s) => console.log(summaryLine(s)),
        (e) => console.error('Aufräumen fehlgeschlagen', e instanceof Error ? e.message : 'Fehler'),
      ),
    );
  },
};
