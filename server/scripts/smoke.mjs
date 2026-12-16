// Rauchtest gegen ein echtes `wrangler dev` mit lokaler D1 (Port 8788, eigener Speicherordner):
//   pnpm --filter mitschrift-sync-server smoke
// Startet und beendet den Worker selbst (nur die eigenen Prozesse, samt workerd).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8788;
const BASE = `http://localhost:${PORT}`;
const ORIGIN = 'http://localhost:5190';
const state = mkdtempSync(join(tmpdir(), 'mitschrift-smoke-'));
const root = new URL('..', import.meta.url).pathname;

const mig = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], { cwd: root, encoding: 'utf8' });
if (mig.status !== 0) {
  console.error(mig.stdout, mig.stderr);
  process.exit(1);
}

let log = '';
const wr = spawn(
  'pnpm',
  ['exec', 'wrangler', 'dev', '--port', String(PORT), '--persist-to', state, '--var', 'BETTER_AUTH_SECRET:smoke-test-secret-smoke-test-secret-123', '--var', 'ALLOW_LOCAL_ORIGINS:1'],
  { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
);
wr.stdout.on('data', (d) => (log += d));
wr.stderr.on('data', (d) => (log += d));

function stop() {
  // Eigene Prozessgruppe (pnpm → wrangler → workerd) beenden.
  try {
    process.kill(-wr.pid, 'SIGTERM');
  } catch {
    /* schon beendet */
  }
  rmSync(state, { recursive: true, force: true });
}

let failed = 0;
function check(name, ok, extra = '') {
  console.log(`${ok ? 'OK  ' : 'FEHLER'} ${name}${ok ? '' : ` ${extra}`}`);
  if (!ok) failed++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ein „Gerät“: entweder mit Cookie (Web) oder Bearer-Token (Tauri). */
function client(mode) {
  const c = { cookie: '', token: '' };
  c.headers = () => ({ Origin: ORIGIN, 'Content-Type': 'application/json', ...(mode === 'cookie' ? { Cookie: c.cookie } : c.token ? { Authorization: `Bearer ${c.token}` } : {}) });
  c.req = (method, path, body) => fetch(BASE + path, { method, headers: c.headers(), body: body ? JSON.stringify(body) : undefined });
  c.login = async (email) => {
    const before = log.length;
    let r = await fetch(`${BASE}/api/auth/email-otp/send-verification-otp`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, type: 'sign-in' }) });
    if (!r.ok) throw new Error(`send otp ${r.status} ${await r.text()}`);
    let otp;
    for (let i = 0; i < 50 && !otp; i++) {
      otp = new RegExp(`Anmeldecode für ${email.replace('.', '\\.')}: (\\d{6})`).exec(log.slice(before))?.[1];
      if (!otp) await sleep(100);
    }
    if (!otp) throw new Error('Code nicht im Log gefunden');
    r = await fetch(`${BASE}/api/auth/sign-in/email-otp`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, otp }) });
    if (!r.ok) throw new Error(`sign in ${r.status} ${await r.text()}`);
    c.cookie = r.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ');
    c.token = r.headers.get('set-auth-token') ?? '';
    return r;
  };
  return c;
}

/** WebSocket mit Ticket; sammelt Nachrichten. */
async function openWs(c, spaceId) {
  const t = await c.req('POST', `/api/spaces/${spaceId}/ticket`);
  if (!t.ok) return { status: t.status };
  const { ticket } = await t.json();
  return { ticket, ...(await connectWs(spaceId, ticket)) };
}
function connectWs(spaceId, ticket) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/api/spaces/${spaceId}/ws?ticket=${encodeURIComponent(ticket)}`);
    const msgs = [];
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    ws.onopen = () => resolve({ ws, msgs, status: 101 });
    ws.onerror = () => resolve({ status: 0 });
  });
}

try {
  for (let i = 0; i < 150 && !log.includes('Ready on'); i++) await sleep(200);
  if (!log.includes('Ready on')) throw new Error('wrangler dev startet nicht:\n' + log);

  const cfg = await (await fetch(`${BASE}/api/auth-config`)).json();
  check('auth-config: E-Mail-Code an, keine Anbieter ohne Secrets', cfg.emailOtp === true && cfg.providers.length === 0, JSON.stringify(cfg));

  const a = client('cookie'); // Besitzer (Web, Cookie)
  const b = client('bearer'); // Bearbeiter (Tauri, Token)
  const d = client('bearer'); // Betrachter
  const o = client('bearer'); // Außenstehende
  await a.login('anna@example.com');
  await b.login('ben@example.com');
  await d.login('dora@example.com');
  await o.login('otto@example.com');
  check('Anmeldung per E-Mail-Code (Cookie und Bearer)', !!a.cookie && !!b.token);
  const me = await (await a.req('GET', '/api/auth/get-session')).json();
  check('Sitzung per Cookie lesbar', me?.user?.email === 'anna@example.com');
  const meB = await (await b.req('GET', '/api/auth/get-session')).json();
  check('Sitzung per Bearer lesbar', meB?.user?.email === 'ben@example.com');
  check('ohne Anmeldung: 401', (await fetch(`${BASE}/api/spaces`, { method: 'POST', headers: { Origin: ORIGIN } })).status === 401);

  const created = await a.req('POST', '/api/spaces');
  const { id } = await created.json();
  check('Bereich anlegen', created.status === 201 && /^[A-Za-z0-9_-]{22}$/.test(id));

  check('Fremde: Einladung erstellen 403', (await o.req('POST', `/api/spaces/${id}/invites`, { role: 'editor' })).status === 403);
  check('Fremde: Ticket 403', (await o.req('POST', `/api/spaces/${id}/ticket`)).status === 403);
  check('Fremde: Updates lesen 403', (await o.req('GET', `/api/spaces/${id}/updates`)).status === 403);
  check('Fremde: Verdichten 403', (await o.req('POST', `/api/spaces/${id}/compact`, { docId: 'x', upToSeq: 0, data: 'AA==' })).status === 403);

  const invE = await (await a.req('POST', `/api/spaces/${id}/invites`, { role: 'editor' })).json();
  const invV = await (await a.req('POST', `/api/spaces/${id}/invites`, { role: 'viewer' })).json();
  const accB = await b.req('POST', '/api/invites/accept', { token: invE.token });
  check('Einladung (Bearbeiter) annehmen', accB.status === 200 && (await accB.json()).role === 'editor');
  check('Einladung ein zweites Mal: 410', (await o.req('POST', '/api/invites/accept', { token: invE.token })).status === 410);
  const accD = await d.req('POST', '/api/invites/accept', { token: invV.token });
  check('Einladung (Betrachter) annehmen', accD.status === 200 && (await accD.json()).role === 'viewer');

  const wa = await openWs(a, id);
  const wb = await openWs(b, id);
  const wd = await openWs(d, id);
  check('WebSocket mit Ticket (Besitzer, Bearbeiter, Betrachter)', wa.status === 101 && wb.status === 101 && wd.status === 101);
  const reuse = await connectWs(id, wa.ticket);
  check('Ticket ein zweites Mal: abgelehnt', reuse.status !== 101 || (await sleep(300), false));
  const noTicket = await connectWs(id, 'x'.repeat(43));
  check('WebSocket ohne gültiges Ticket abgelehnt', noTicket.status !== 101);

  wa.ws.send(JSON.stringify({ t: 'update', id: 1, docId: 'doc1', data: 'AQID' }));
  await sleep(500);
  check('Besitzer: Update bestätigt', wa.msgs.some((m) => m.t === 'ack' && m.id === 1));
  check('Bearbeiter erhält Update live', wb.msgs.some((m) => m.t === 'update' && m.docId === 'doc1' && m.data === 'AQID'));
  check('Betrachter erhält Update live', wd.msgs.some((m) => m.t === 'update' && m.docId === 'doc1'));

  wb.ws.send(JSON.stringify({ t: 'update', id: 2, docId: 'doc1', data: 'BAUG' }));
  await sleep(400);
  check('Bearbeiter schreibt, Besitzer erhält es', wa.msgs.some((m) => m.t === 'update' && m.data === 'BAUG'));

  const before = wa.msgs.length;
  wd.ws.send(JSON.stringify({ t: 'update', id: 3, docId: 'doc1', data: 'Bwg=' }));
  await sleep(500);
  check('Betrachter: Schreiben abgelehnt', wd.msgs.some((m) => m.t === 'error' && m.id === 3) && !wd.msgs.some((m) => m.t === 'ack'));
  check('Betrachter-Update erreicht niemanden', wa.msgs.length === before);

  const ups = await (await d.req('GET', `/api/spaces/${id}/updates?since=0`)).json();
  check('Betrachter darf lesen (2 Updates im Log)', ups.updates?.length === 2, JSON.stringify(ups));
  check('Betrachter: Verdichten 403', (await d.req('POST', `/api/spaces/${id}/compact`, { docId: 'doc1', upToSeq: 2, data: 'AA==' })).status === 403);
  check('Bearbeiter: Verdichten ok', (await b.req('POST', `/api/spaces/${id}/compact`, { docId: 'doc1', upToSeq: 2, data: 'AA==' })).status === 200);

  // Konto löschen: Außenstehende, dann die Besitzerin samt Bereich.
  check('Konto löschen (Außenstehende)', (await o.req('DELETE', '/api/account')).status === 200);
  check('danach: Sitzung ungültig (401)', (await o.req('POST', '/api/spaces')).status === 401);
  check('Konto löschen (Besitzerin)', (await a.req('DELETE', '/api/account')).status === 200);
  check('Bereich der Besitzerin ist weg (Ticket 403)', (await b.req('POST', `/api/spaces/${id}/ticket`)).status === 403);
  for (const w of [wa, wb, wd]) w.ws?.close();
} catch (e) {
  console.error(e);
  failed++;
} finally {
  stop();
}
console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlles bestanden');
process.exit(failed ? 1 : 0);
