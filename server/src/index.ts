import { createAuth, enabledProviders, originAllowed } from './auth';
import type { Env } from './env';
import { SpaceDO } from './space';
import {
  HttpError,
  acceptInvite,
  consumeTicket,
  createInvite,
  createSpace,
  d1Db,
  deleteAccountData,
  issueTicket,
  ownedSpaceIds,
  requireRole,
  type Db,
} from './spaces';

export { SpaceDO };

const SPACE_ID = /^[A-Za-z0-9_-]{22,64}$/;

/** CORS nur für bekannte Seiten (Web-App, Tauri); die Web-App läuft normalerweise im selben Origin. */
function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin');
  if (!origin || !originAllowed(origin, env)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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
  if (path.startsWith('/api/auth/')) return auth.handler(req);

  // WebSocket: Anmeldung über Einmal-Ticket (Browser können keine Header setzen).
  const ws = /^\/api\/spaces\/([^/]+)\/ws$/.exec(path);
  if (ws && SPACE_ID.test(ws[1])) {
    if (req.headers.get('Upgrade') !== 'websocket') return text('WebSocket erwartet', 426);
    const t = await consumeTicket(db, ws[1], url.searchParams.get('ticket') ?? '');
    if (!t) return text('Ticket ungültig oder abgelaufen', 401);
    return toSpace(env, ws[1], req, t.role);
  }

  const session = await auth.api.getSession({ headers: req.headers });
  const user = session?.user;
  if (!user) return text('Bitte anmelden.', 401);

  if (path === '/api/account' && req.method === 'DELETE') {
    // Daten der eigenen Bereiche zuerst aus den Durable Objects entfernen, dann die Zeilen in D1.
    for (const id of await ownedSpaceIds(db, user.id)) await env.SPACE.get(env.SPACE.idFromName(id)).wipe();
    await deleteAccountData(db, user.id, user.email);
    return json({ ok: true });
  }

  if (path === '/api/spaces' && req.method === 'POST') return json(await createSpace(db, user.id), 201);

  if (path === '/api/invites/accept' && req.method === 'POST') {
    const body = await readJson(req);
    return json(await acceptInvite(db, user.id, String(body.token ?? '')));
  }

  const m = /^\/api\/spaces\/([^/]+)\/(ticket|invites|me|updates|compact)$/.exec(path);
  if (!m || !SPACE_ID.test(m[1])) return text('Nicht gefunden', 404);
  const [, spaceId, action] = m;

  if (action === 'ticket' && req.method === 'POST') return json(await issueTicket(db, spaceId, user.id));
  if (action === 'invites' && req.method === 'POST') {
    const body = await readJson(req);
    return json(await createInvite(db, spaceId, user.id, body.role as 'editor' | 'viewer'), 201);
  }
  if (action === 'me' && req.method === 'GET') return json({ role: await requireRole(db, spaceId, user.id) });
  if (action === 'updates' && req.method === 'GET') return toSpace(env, spaceId, req, await requireRole(db, spaceId, user.id));
  if (action === 'compact' && req.method === 'POST') return toSpace(env, spaceId, req, await requireRole(db, spaceId, user.id, 'editor'));
  return text('Nicht gefunden', 404);
}

/** Anfrage an das Durable Object des Bereichs; die Rolle setzt allein der Worker. */
function toSpace(env: Env, spaceId: string, req: Request, role: string): Promise<Response> {
  const fwd = new Request(req);
  fwd.headers.delete('Cookie');
  fwd.headers.delete('Authorization');
  fwd.headers.set('x-space-role', role);
  return env.SPACE.get(env.SPACE.idFromName(spaceId)).fetch(fwd);
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!new URL(req.url).pathname.startsWith('/api/')) return withCors(text('Nicht gefunden', 404), cors);
    try {
      return withCors(await handle(req, env, ctx, cors), cors);
    } catch (e) {
      if (e instanceof HttpError) return withCors(json({ error: e.message }, e.status), cors);
      console.error(e);
      return withCors(json({ error: 'Serverfehler' }, 500), cors);
    }
  },
};
