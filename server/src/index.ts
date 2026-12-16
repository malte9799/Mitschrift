import { SpaceDO } from './space';

export { SpaceDO };

interface Env {
  SPACE: DurableObjectNamespace;
}

const SPACE_ID = /^[A-Za-z0-9_-]{22,64}$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const m = /^\/api\/spaces\/([^/]+)\/(ws|updates|compact)$/.exec(new URL(req.url).pathname);
    if (!m || !SPACE_ID.test(m[1])) return new Response('Nicht gefunden', { status: 404, headers: CORS });
    const res = await env.SPACE.get(env.SPACE.idFromName(m[1])).fetch(req);
    if (res.status === 101) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
    return out;
  },
};
