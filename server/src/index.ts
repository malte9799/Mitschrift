import { getAccountKeys, rewrapRecovery, setupAccountKeys, sharedPublicKey } from './accountKeys';
import { createAuth, enabledProviders, originAllowed } from './auth';
import { approvePairing, createPairing, pairingInfo, pollPairing, rateLimit, scanPairing } from './pairing';
import type { Env } from './env';
import { isOtpSendRequest, limitOtpRequest } from './otpLimit';
import { SpaceDO } from './space';
import {
  HttpError,
  acceptInvite,
  consumeTicket,
  createInvite,
  createSpace,
  d1Db,
  deleteAccountData,
  getMember,
  getMemberKeys,
  grantMemberKeys,
  issueTicket,
  listMembers,
  ownedSpaceIds,
  putOwnKey,
  removeMember,
  requireRole,
  rotateSpaceKey,
  userSpaces,
  type Db,
} from './spaces';

export { SpaceDO };

/** Alle Durable Objects der Bereiche liegen in der EU (Datenresidenz); die Jurisdiktion steckt in der ID. */
export const spaceStub = (env: Pick<Env, 'SPACE'>, spaceId: string) => env.SPACE.get(env.SPACE.jurisdiction('eu').idFromName(spaceId));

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
    if (isOtpSendRequest(req)) {
      const body = (await readJson(req.clone())) as { email?: unknown };
      const ip = req.headers.get('cf-connecting-ip') ?? 'lokal';
      await limitOtpRequest(db, typeof body.email === 'string' ? body.email : '', ip);
    }
    return auth.handler(req);
  }

  // WebSocket: Anmeldung über Einmal-Ticket (Browser können keine Header setzen).
  const ws = /^\/api\/spaces\/([^/]+)\/ws$/.exec(path);
  if (ws && SPACE_ID.test(ws[1])) {
    if (req.headers.get('Upgrade') !== 'websocket') return text('WebSocket erwartet', 426);
    const t = await consumeTicket(db, ws[1], url.searchParams.get('ticket') ?? '');
    if (!t) return text('Ticket ungültig oder abgelaufen', 401);
    return toSpace(env, ws[1], req, t.role, t.userId);
  }

  // Kopplung (ohne Anmeldung): neue Anfrage (je IP begrenzt) und Stand abfragen. Abholen übernimmt das Plugin `/api/auth/pairing/claim`.
  if (path === '/api/pairing' && req.method === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') ?? req.headers.get('x-forwarded-for') ?? 'lokal';
    await rateLimit(db, `pairing:${ip}`, 10, 10 * 60 * 1000);
    const cf = (req as Request & { cf?: { city?: string; country?: string } }).cf;
    const place = [cf?.city, cf?.country].filter(Boolean).join(', ');
    return json(await createPairing(db, { publicKey: (await readJson(req)).publicKey, userAgent: req.headers.get('User-Agent'), place }), 201);
  }
  const pp = /^\/api\/pairing\/([^/]+)$/.exec(path);
  if (pp && req.method === 'GET') return json(await pollPairing(db, decodeURIComponent(pp[1]), req.headers.get('X-Poll-Secret') ?? ''));

  const session = await auth.api.getSession({ headers: req.headers });
  const user = session?.user;
  if (!user) return text('Bitte anmelden.', 401);

  if (path === '/api/account' && req.method === 'DELETE') {
    // Daten der eigenen Bereiche zuerst aus den Durable Objects entfernen, dann die Zeilen in D1.
    for (const id of await ownedSpaceIds(db, user.id)) await spaceStub(env, id).wipe();
    await deleteAccountData(db, user.id, user.email);
    return json({ ok: true });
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
  if (pk && req.method === 'GET') return json({ publicKey: await sharedPublicKey(db, user.id, decodeURIComponent(pk[1])) });

  if (path === '/api/spaces' && req.method === 'GET') return json({ spaces: await userSpaces(db, user.id) });
  if (path === '/api/spaces' && req.method === 'POST') {
    const body = await readJson(req);
    return json(await createSpace(db, user.id, { id: body.id, wrappedKey: body.wrappedKey }), 201);
  }

  if (path === '/api/invites/accept' && req.method === 'POST') {
    const body = await readJson(req);
    const r = await acceptInvite(db, user.id, String(body.token ?? ''), body.proof);
    // Besitzer-Geräte, die gerade online sind, sehen das neue wartende Mitglied sofort.
    if (r.status === 'pending_key') ctx.waitUntil(spaceStub(env, r.spaceId).notify('members'));
    return json(r);
  }

  // Kopplung (angemeldet): Anfrage ansehen, scannen, bestätigen.
  const pa = /^\/api\/pairing\/([^/]+)\/(info|scan|approve)$/.exec(path);
  if (pa) {
    const pid = decodeURIComponent(pa[1]);
    if (pa[2] === 'info' && req.method === 'GET') return json(await pairingInfo(db, pid));
    if (pa[2] === 'scan' && req.method === 'POST') return json(await scanPairing(db, pid, user.id, (await readJson(req)).approverKey));
    if (pa[2] === 'approve' && req.method === 'POST') {
      await approvePairing(db, pid, user.id, (await readJson(req)).sealedAmk);
      return json({ ok: true });
    }
  }

  const mk = /^\/api\/spaces\/([^/]+)\/members\/([^/]+)\/keys$/.exec(path);
  const rm = /^\/api\/spaces\/([^/]+)\/members\/([^/]+)$/.exec(path);
  if (rm && SPACE_ID.test(rm[1]) && req.method === 'DELETE') {
    const target = decodeURIComponent(rm[2]);
    const r = await removeMember(db, rm[1], user.id, target);
    // Offene Verbindungen des Entfernten sofort schließen; die übrigen Geräte erfahren von der Änderung.
    const stub = spaceStub(env, rm[1]);
    await stub.kick(target);
    ctx.waitUntil(stub.notify('members'));
    return json(r);
  }

  if (mk && SPACE_ID.test(mk[1]) && req.method === 'POST') {
    await grantMemberKeys(db, mk[1], user.id, decodeURIComponent(mk[2]), (await readJson(req)).keys);
    return json({ ok: true });
  }

  const m = /^\/api\/spaces\/([^/]+)\/(ticket|invites|me|updates|compact|members|keys|keys\/me|rotate)$/.exec(path);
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
    if (!me) throw new HttpError(403, 'Kein Zugriff auf diesen Bereich.');
    return json(me);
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
  return spaceStub(env, spaceId).fetch(fwd);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!new URL(req.url).pathname.startsWith('/api/')) return withCors(text('Nicht gefunden', 404), cors);
    try {
      return withCors(await handle(req, env, ctx, cors), cors);
    } catch (e) {
      if (e instanceof HttpError) return withCors(json({ error: e.message, message: e.message }, e.status), cors);
      console.error(e);
      return withCors(json({ error: 'Serverfehler' }, 500), cors);
    }
  },
};
