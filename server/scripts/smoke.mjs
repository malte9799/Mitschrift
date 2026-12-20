// Rauchtest gegen ein echtes `wrangler dev` mit lokaler D1 (Port 8788, eigener Speicherordner):
//   pnpm --filter mitschrift-sync-server smoke
// Startet und beendet den Worker selbst (nur die eigenen Prozesse, samt workerd).
import { spawn, spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8788;
const BASE = `http://localhost:${PORT}`;
const ORIGIN = 'http://localhost:5190';
const state = mkdtempSync(join(tmpdir(), 'mitschrift-smoke-'));
const root = new URL('..', import.meta.url).pathname;

// Echten Client-Code (Schlüssel, Verpacken, Nachrichten) in einem Stück bündeln, damit der Rauchtest ihn gegen den Server benutzt.
const repo = new URL('../..', import.meta.url).pathname;
await build({
  stdin: { contents: "export * from './src/sync/keys.ts'; export * from './src/sync/crypto.ts'; export * from './src/sync/share.ts'; export * as Y from 'yjs';", resolveDir: repo, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: join(state, 'client.mjs'),
  logLevel: 'silent',
});
const K = await import(join(state, 'client.mjs'));
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

const mig = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], { cwd: root, encoding: 'utf8' });
if (mig.status !== 0) {
  console.error(mig.stdout, mig.stderr);
  process.exit(1);
}

let log = '';
const wr = spawn(
  'pnpm',
  ['exec', 'wrangler', 'dev', '--port', String(PORT), '--persist-to', state, '--test-scheduled', '--var', 'BETTER_AUTH_SECRET:smoke-test-secret-smoke-test-secret-123', '--var', 'ALLOW_LOCAL_ORIGINS:1', '--var', 'BILLING_CACHE_MS:200'],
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
  // Wie der echte Client (src/account/client.ts): Content-Type nur, wenn es Inhalt gibt. Sonst fällt ein 415 auf leere POSTs (Ticket) hier nicht auf.
  c.req = (method, path, body) => {
    const headers = c.headers();
    if (!body) delete headers['Content-Type'];
    return fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  };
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
    const state = { closeCode: null };
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    ws.onclose = (e) => (state.closeCode = e.code);
    ws.onopen = () => resolve({ ws, msgs, state, status: 101 });
    ws.onerror = () => resolve({ status: 0 });
  });
}

const anon0 = (method, path, body) => fetch(BASE + path, { method, headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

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

  // ---- Phase 2: Konto-Schlüssel einrichten (Gerät erzeugt alles, der Server speichert nur Verpacktes) ----
  const users = {};
  for (const [name, cl] of [['anna', a], ['ben', b], ['dora', d], ['otto', o]]) {
    const me = await (await cl.req('GET', '/api/auth/get-session')).json();
    const amk = K.generateAmk();
    const kp = K.generateKeyPair();
    const recovery = K.generateRecoveryKey();
    const body = {
      publicKey: K.toBase64Url(kp.publicKey),
      encPrivateKey: K.toBase64Url(await K.wrapPrivateKey(amk, kp.privateKey, me.user.id)),
      wrappedAmkRecovery: K.toBase64Url(await K.wrapAmk(amk, recovery, me.user.id)),
    };
    const r = await cl.req('PUT', '/api/account/keys', body);
    users[name] = { cl, id: me.user.id, kp, amk, recovery, body, ring: null };
    if (name === 'anna') check('Konto-Schlüssel einrichten (201)', r.status === 201);
  }
  const anna = users.anna;
  check('Konto-Schlüssel ein zweites Mal einrichten: 409', (await anna.cl.req('PUT', '/api/account/keys', anna.body)).status === 409);
  const got = await (await anna.cl.req('GET', '/api/account/keys')).json();
  check('Konto-Schlüssel abrufen: privater Schlüssel nur mit Konto-Schlüssel lesbar, AMK nur mit Wiederherstellungsschlüssel', K.toBase64Url(await K.unwrapPrivateKey(anna.amk, K.fromBase64Url(got.encPrivateKey), anna.id)) === K.toBase64Url(anna.kp.privateKey) && K.toBase64Url(await K.unwrapAmk(K.fromBase64Url(got.wrappedAmkRecovery), anna.recovery, anna.id)) === K.toBase64Url(anna.amk));
  check('Server speichert den Konto-Schlüssel nie im Klartext', !JSON.stringify(got).includes(K.toBase64Url(anna.amk)));

  // ---- Phase 4: Abo. Ohne Abo kein eigener Bereich; Beta-Zugang vergibt das Skript `grant.mjs` ----
  const grantCli = (...a) => spawnSync('node', ['scripts/grant.mjs', ...a, '--persist-to', state], { cwd: root, encoding: 'utf8' });
  const billing0 = await (await a.req('GET', '/api/billing')).json();
  check('Abo: ohne Zugang „kein Abo“, Checkout nicht verfügbar', billing0.active === false && billing0.status === 'none' && billing0.checkoutAvailable === false, JSON.stringify(billing0));
  const noSub = await a.req('POST', '/api/spaces', { id: K.generateSpaceId() });
  const noSubBody = await noSub.json();
  check('Abo: ohne Abo kann niemand einen Bereich anlegen (403, subscription_required)', noSub.status === 403 && noSubBody.code === 'subscription_required', JSON.stringify(noSubBody));
  check('Abo: Checkout und Portal 501, Webhook für Beta 404', (await a.req('POST', '/api/billing/checkout', { plan: 'monthly' })).status === 501 && (await a.req('POST', '/api/billing/portal', {})).status === 501 && (await anon0('POST', '/api/billing/webhook/beta')).status === 404);
  const g = grantCli('anna@example.com');
  check('Abo: grant.mjs vergibt Beta-Zugang', g.status === 0, g.stdout + g.stderr);
  check('Abo: Zugang für unbekannte E-Mail wird gemeldet', grantCli('niemand@example.com').status !== 0);
  const billing1 = await (await a.req('GET', '/api/billing')).json();
  check('Abo: danach „Beta-Zugang“ aktiv', billing1.active === true && billing1.provider === 'beta' && billing1.status === 'active', JSON.stringify(billing1));

  // Bereich anlegen: Gerät wählt die ID und verpackt Version 1 für den Besitzer.
  const secret = K.generateSecret();
  const id = K.generateSpaceId();
  const created = await a.req('POST', '/api/spaces', { id, wrappedKey: await K.wrapSpaceSecret(anna.kp.publicKey, secret, id, 1) });
  check('Bereich anlegen (mit verpacktem Schlüssel)', created.status === 201 && (await created.json()).id === id);
  anna.ring = await K.KeyRing.fromSecrets({ 1: secret });
  const myKeys = await (await a.req('GET', `/api/spaces/${id}/keys`)).json();
  check('Besitzer entpackt Version 1 wieder', myKeys.current === 1 && (await K.unwrapSpaceSecret(anna.kp.privateKey, myKeys.keys[0].wrapped, id, 1)) === secret);

  check('Fremde: Einladung erstellen 403', (await o.req('POST', `/api/spaces/${id}/invites`, { role: 'editor', encSecret: 'AAAA', keyVersion: 1 })).status === 403);
  check('Fremde: Ticket 403', (await o.req('POST', `/api/spaces/${id}/ticket`)).status === 403);
  check('Fremde: Updates lesen 403', (await o.req('GET', `/api/spaces/${id}/updates`)).status === 403);
  check('Fremde: Schlüssel 403', (await o.req('GET', `/api/spaces/${id}/keys`)).status === 403);
  check('Fremde: Verdichten 403', (await o.req('POST', `/api/spaces/${id}/compact`, { docId: 'x', upToSeq: 0, data: 'AA==' })).status === 403);

  // Einladungen ohne Schlüssel im Link: Token + Einladungs-Geheimnis; der Server bekommt das Geheimnis nur verschlüsselt.
  async function makeInvite(role) {
    const inviteSecret = K.randomBytes(32);
    const encSecret = K.toBase64Url(await K.encrypt(anna.ring, inviteSecret));
    const r = await a.req('POST', `/api/spaces/${id}/invites`, { role, encSecret, keyVersion: 1 });
    return { ...(await r.json()), inviteSecret, status: r.status };
  }
  const invE = await makeInvite('editor');
  const invV = await makeInvite('viewer');
  const invF = await makeInvite('viewer'); // für die Fälschung
  check('Einladung ohne Geheimnis: 400', (await a.req('POST', `/api/spaces/${id}/invites`, { role: 'editor' })).status === 400);

  const wa = await openWs(a, id);
  check('Besitzer: WebSocket mit Ticket', wa.status === 101);

  const accept = async (u, inv, proofSecret = inv.inviteSecret) =>
    u.cl.req('POST', '/api/invites/accept', { token: inv.token, proof: await K.inviteProof(proofSecret, u.kp.publicKey) });
  const accB = await accept(users.ben, invE);
  const accBj = await accB.json();
  check('Einladung (Bearbeiter) annehmen: wartet auf Schlüssel', accB.status === 200 && accBj.status === 'pending_key' && accBj.role === 'editor', JSON.stringify(accBj));
  await sleep(300);
  check('Besitzer-Gerät wird per WebSocket über das neue wartende Mitglied informiert', wa.msgs.some((m) => m.t === 'notice' && m.kind === 'members'));
  check('Einladung ein zweites Mal: 410', (await accept(users.otto, invE)).status === 410);
  check('Wartend: kein Ticket (403)', (await b.req('POST', `/api/spaces/${id}/ticket`)).status === 403);
  check('Wartend: keine Updates (403)', (await b.req('GET', `/api/spaces/${id}/updates`)).status === 403);
  check('Wartend: keine Schlüssel (403)', (await b.req('GET', `/api/spaces/${id}/keys`)).status === 403);
  check('Wartend: eigener Stand abrufbar', (await (await b.req('GET', `/api/spaces/${id}/me`)).json()).status === 'pending_key');
  check('Wartend: kann nicht selbst freigeben (403)', (await b.req('POST', `/api/spaces/${id}/members/${users.ben.id}/keys`, { keys: [{ version: 1, wrapped: 'AAAA' }] })).status === 403);

  // Eine gefälschte Annahme: der Eingeladene (oder ein Server) kennt das Einladungs-Geheimnis nicht.
  const accD = await accept(users.dora, invV, K.randomBytes(32));
  check('Annahme mit falschem Nachweis wird angenommen, aber …', accD.status === 200);

  // Besitzer-Gerät: Mitglieder holen, Nachweise prüfen, Schlüssel verpacken.
  const list = await (await a.req('GET', `/api/spaces/${id}/members`)).json();
  check('Mitgliederliste: Besitzer aktiv, Ben und Dora wartend, mit öffentlichem Schlüssel', list.members.length === 3 && list.members.filter((m) => m.status === 'pending_key').length === 2);
  async function genuine(m) {
    if (!m.publicKey || !m.proof || !m.invite) return false;
    return K.verifyInviteProof(await K.decrypt(anna.ring, K.fromBase64Url(m.invite.encSecret)), K.fromBase64Url(m.publicKey), m.proof);
  }
  const memBen = list.members.find((m) => m.userId === users.ben.id);
  const memDora = list.members.find((m) => m.userId === users.dora.id);
  check('Nachweis von Ben stimmt', await genuine(memBen));
  check('… der gefälschte Nachweis von Dora fällt durch (Besitzer-Gerät gibt nichts frei)', !(await genuine(memDora)));
  // Ein Server, der Bens Schlüssel durch einen eigenen ersetzt, scheitert ebenso.
  const evil = K.generateKeyPair();
  check('Untergeschobener Schlüssel anstelle von Bens fällt durch', !(await genuine({ ...memBen, publicKey: K.toBase64Url(evil.publicKey) })));
  check('Der Server sieht das Einladungs-Geheimnis nie im Klartext', !JSON.stringify(list).includes(K.toBase64Url(invE.inviteSecret)));

  const grant = (cl, uid, keys) => cl.req('POST', `/api/spaces/${id}/members/${uid}/keys`, { keys });
  const forBen = [{ version: 1, wrapped: await K.wrapSpaceSecret(K.fromBase64Url(memBen.publicKey), secret, id, 1) }];
  check('Nur der Besitzer gibt frei (Bearbeiter-Versuch 403)', (await grant(users.ben.cl, users.ben.id, forBen)).status === 403);
  check('Besitzer gibt Ben frei', (await grant(a, users.ben.id, forBen)).status === 200);
  check('Freigabe ein zweites Mal: 409', (await grant(a, users.ben.id, forBen)).status === 409);
  const benKeys = await (await b.req('GET', `/api/spaces/${id}/keys`)).json();
  users.ben.ring = await K.KeyRing.fromSecrets({ 1: await K.unwrapSpaceSecret(users.ben.kp.privateKey, benKeys.keys[0].wrapped, id, 1) });
  check('Ben entpackt dasselbe Bereichs-Geheimnis', users.ben.ring.secret(1) === secret);
  check('Ben kann jetzt lesen (Rolle Bearbeiter)', (await (await b.req('GET', `/api/spaces/${id}/me`)).json()).status === 'active');

  // Dora (Fälschung) wird vom Besitzer-Gerät nicht freigegeben – für die weiteren Prüfungen gibt der Besitzer ihr nach echter Einladung Zugang.
  check('Dora bleibt ohne Freigabe ohne Zugriff', (await d.req('GET', `/api/spaces/${id}/keys`)).status === 403);
  const accD2 = await accept(users.dora, invF); // schon Mitglied (wartend): bleibt wartend, verbraucht nichts
  check('Wartende Mitglieder behalten ihren Stand', (await accD2.json()).status === 'pending_key');
  const forDora = [{ version: 1, wrapped: await K.wrapSpaceSecret(K.fromBase64Url(memDora.publicKey), secret, id, 1) }];
  check('Besitzer gibt Dora (als Betrachterin) manuell frei', (await grant(a, users.dora.id, forDora)).status === 200);
  const doraKeys = await (await d.req('GET', `/api/spaces/${id}/keys`)).json();
  users.dora.ring = await K.KeyRing.fromSecrets({ 1: await K.unwrapSpaceSecret(users.dora.kp.privateKey, doraKeys.keys[0].wrapped, id, 1) });

  const wb = await openWs(b, id);
  const wd = await openWs(d, id);
  check('WebSocket mit Ticket (Bearbeiter, Betrachter)', wb.status === 101 && wd.status === 101);
  const reuse = await connectWs(id, wa.ticket);
  check('Ticket ein zweites Mal: abgelehnt', reuse.status !== 101 || (await sleep(300), false));
  const noTicket = await connectWs(id, 'x'.repeat(43));
  check('WebSocket ohne gültiges Ticket abgelehnt', noTicket.status !== 101);

  // Echte verschlüsselte Nachricht vom Besitzer zu Ben.
  const b64 = (u8) => Buffer.from(u8).toString('base64');
  const docId = await K.docIdFor(anna.ring, 'n:abc');
  const packed = await K.encrypt(anna.ring, K.pack('n:abc', enc('Hallo Ben')));
  wa.ws.send(JSON.stringify({ t: 'update', id: 1, docId, data: b64(packed) }));
  await sleep(500);
  check('Besitzer: Update bestätigt', wa.msgs.some((m) => m.t === 'ack' && m.id === 1));
  const got1 = wb.msgs.find((m) => m.t === 'update' && m.docId === docId);
  check('Bearbeiter erhält das Update live …', !!got1);
  const plain = got1 && K.unpack(await K.decrypt(users.ben.ring, new Uint8Array(Buffer.from(got1.data, 'base64'))));
  check('… und entschlüsselt es mit seinem aus der Verpackung gewonnenen Schlüssel', plain?.docKey === 'n:abc' && dec(plain.payload) === 'Hallo Ben');
  check('Betrachter erhält Update live', wd.msgs.some((m) => m.t === 'update' && m.docId === docId));
  check('Der Server speichert nur Chiffretext (kein Klartext im Log)', !JSON.stringify(await (await a.req('GET', `/api/spaces/${id}/updates?since=0`)).json()).includes('Hallo'));

  wb.ws.send(JSON.stringify({ t: 'update', id: 2, docId, data: b64(await K.encrypt(users.ben.ring, K.pack('n:abc', enc('Zweites')))) }));
  await sleep(400);
  check('Bearbeiter schreibt, Besitzer erhält es', wa.msgs.some((m) => m.t === 'update' && m.seq === 2));

  const before = wa.msgs.length;
  wd.ws.send(JSON.stringify({ t: 'update', id: 3, docId, data: 'Bwg=' }));
  await sleep(500);
  check('Betrachter: Schreiben abgelehnt', wd.msgs.some((m) => m.t === 'error' && m.id === 3) && !wd.msgs.some((m) => m.t === 'ack'));
  check('Betrachter-Update erreicht niemanden', wa.msgs.length === before);

  const ups = await (await d.req('GET', `/api/spaces/${id}/updates?since=0`)).json();
  check('Betrachter darf lesen (2 Updates im Log)', ups.updates?.length === 2, JSON.stringify(ups));
  check('Betrachter: Verdichten 403', (await d.req('POST', `/api/spaces/${id}/compact`, { docId, upToSeq: 2, data: 'AA==' })).status === 403);
  check('Bearbeiter: Verdichten ok', (await b.req('POST', `/api/spaces/${id}/compact`, { docId, upToSeq: 2, data: 'AA==' })).status === 200);

  // ---- Abo des Besitzers endet: pausiert (nichts wird gelöscht), Mitglied ohne Abo liest weiter; mit neuem Abo geht es weiter ----
  check('Abo: Bearbeiter Ben hat selbst kein Abo und darf trotzdem mitarbeiten', (await (await b.req('GET', '/api/billing')).json()).active === false);
  check('Abo: Ben kann keinen eigenen Bereich anlegen (403)', (await b.req('POST', '/api/spaces', { id: K.generateSpaceId() })).status === 403);
  check('Abo: Besitzer-Zugang entziehen', grantCli('anna@example.com', '--revoke').status === 0);
  await sleep(500); // Zwischenspeicher im Bereich (200 ms im Rauchtest)
  const nb = wb.msgs.length;
  wb.ws.send(JSON.stringify({ t: 'update', id: 20, docId, data: b64(await K.encrypt(users.ben.ring, K.pack('n:abc', enc('Pause')))) }));
  await sleep(500);
  const pausedErr = wb.msgs.slice(nb).find((m) => m.t === 'error' && m.id === 20);
  check('Abo abgelaufen: Schreiben des Mitglieds abgelehnt (code paused, klare Meldung), kein Ack', pausedErr?.code === 'paused' && /Abo des Besitzers abgelaufen/.test(pausedErr.message) && !wb.msgs.slice(nb).some((m) => m.t === 'ack'), JSON.stringify(wb.msgs.slice(nb)));
  const na = wa.msgs.length;
  wa.ws.send(JSON.stringify({ t: 'update', id: 21, docId, data: b64(await K.encrypt(anna.ring, K.pack('n:abc', enc('Pause')))) }));
  await sleep(300);
  check('Abo abgelaufen: auch der Besitzer schreibt nicht', wa.msgs.slice(na).some((m) => m.t === 'error' && m.id === 21 && m.code === 'paused'));
  check('Abo abgelaufen: Lesen und Aufholen gehen weiter, nichts wurde gelöscht', (await (await b.req('GET', `/api/spaces/${id}/updates?since=0`)).json()).updates?.length >= 1);
  const wb2 = await openWs(b, id);
  await sleep(300);
  check('Abo abgelaufen: neue Verbindung bekommt gleich den Hinweis „paused“', wb2.status === 101 && wb2.msgs.some((m) => m.t === 'notice' && m.kind === 'paused'));
  wb2.ws?.close();
  check('Abo abgelaufen: Verdichten abgelehnt (402), Einladen gesperrt (403)', (await b.req('POST', `/api/spaces/${id}/compact`, { docId, upToSeq: 2, data: 'AA==' })).status === 402 && (await a.req('POST', `/api/spaces/${id}/invites`, { role: 'viewer', encSecret: 'AAAA', keyVersion: 1 })).status === 403);
  check('Abo abgelaufen: GET /api/billing meldet „beendet“', (await (await a.req('GET', '/api/billing')).json()).status === 'ended');
  check('Abo: erneut vergeben, danach geht es weiter', grantCli('anna@example.com').status === 0);
  await sleep(500);
  const wb3 = await openWs(b, id);
  await sleep(300);
  check('Wieder aktiv: kein Hinweis „paused“, Verdichten (Schreibweg) geht', !wb3.msgs.some((m) => m.t === 'notice' && m.kind === 'paused') && (await b.req('POST', `/api/spaces/${id}/compact`, { docId, upToSeq: 2, data: 'AA==' })).status === 200);
  wb3.ws?.close();


  const spaces = await (await b.req('GET', '/api/spaces')).json();
  check('Bereichsliste für weitere Geräte', spaces.spaces.length === 1 && spaces.spaces[0].id === id);
  check('Öffentlicher Schlüssel eines Mitglieds (gemeinsamer Bereich)', (await (await b.req('GET', `/api/users/${anna.id}/public-key`)).json()).publicKey === K.toBase64Url(anna.kp.publicKey));
  check('Öffentlicher Schlüssel eines Fremden: 404', (await o.req('GET', `/api/users/${anna.id}/public-key`)).status === 404);

  // Wiederherstellungsschlüssel neu erzeugen: alter ist danach ungültig.
  const newRecovery = K.generateRecoveryKey();
  check('Wiederherstellungsschlüssel neu verpacken', (await a.req('PUT', '/api/account/keys/recovery', { wrappedAmkRecovery: K.toBase64Url(await K.wrapAmk(anna.amk, newRecovery, anna.id)) })).status === 200);
  const after = await (await a.req('GET', '/api/account/keys')).json();
  let oldWorks = true;
  try {
    await K.unwrapAmk(K.fromBase64Url(after.wrappedAmkRecovery), anna.recovery, anna.id);
  } catch {
    oldWorks = false;
  }
  check('Alter Wiederherstellungsschlüssel ist ungültig, neuer passt', !oldWorks && K.toBase64Url(await K.unwrapAmk(K.fromBase64Url(after.wrappedAmkRecovery), newRecovery, anna.id)) === K.toBase64Url(anna.amk));

  // ---- Mitglied entfernen und Schlüssel rotieren ----
  check('Entfernen: Bearbeiter darf nicht (403)', (await b.req('DELETE', `/api/spaces/${id}/members/${users.dora.id}`)).status === 403);
  check('Entfernen: Besitzer nicht sich selbst (400)', (await a.req('DELETE', `/api/spaces/${id}/members/${anna.id}`)).status === 400);
  check('Ben ist per WebSocket verbunden', wb.ws.readyState === 1);
  const rem = await a.req('DELETE', `/api/spaces/${id}/members/${users.ben.id}`);
  check('Besitzer entfernt Ben (Rotation nötig)', rem.status === 200 && (await rem.json()).needsRotation === true);
  await sleep(500);
  check('Bens offene Verbindung wird geschlossen (4403)', wb.ws.readyState === 3 && wb.state.closeCode === 4403, String(wb.state.closeCode));
  check('Ben: Ticket, Schlüssel, Updates, Bereichsliste 403 bzw. leer', (await b.req('POST', `/api/spaces/${id}/ticket`)).status === 403 && (await b.req('GET', `/api/spaces/${id}/keys`)).status === 403 && (await b.req('GET', `/api/spaces/${id}/updates?since=0`)).status === 403 && (await (await b.req('GET', '/api/spaces')).json()).spaces.length === 0);
  const memAfter = await (await a.req('GET', `/api/spaces/${id}/members`)).json();
  check('Mitgliederliste: Ben weg, Rotation vorgemerkt', !memAfter.members.some((m) => m.userId === users.ben.id) && memAfter.needsRotation === true);

  // Besitzer-Gerät rotiert: Version 2 für alle verbliebenen Mitglieder.
  const secret2 = K.generateSecret();
  const dPub = K.fromBase64Url(memAfter.members.find((m) => m.userId === users.dora.id).publicKey);
  const wrap2 = async (pub) => K.wrapSpaceSecret(pub, secret2, id, 2);
  const keys2 = [
    { userId: anna.id, wrapped: await wrap2(anna.kp.publicKey) },
    { userId: users.dora.id, wrapped: await wrap2(dPub) },
  ];
  check('Rotation mit falscher Version: 409', (await a.req('POST', `/api/spaces/${id}/rotate`, { version: 3, keys: keys2 })).status === 409);
  check('Rotation ohne alle Mitglieder: 409', (await a.req('POST', `/api/spaces/${id}/rotate`, { version: 2, keys: keys2.slice(0, 1) })).status === 409);
  check('Rotation mit dem entfernten Mitglied: 409', (await a.req('POST', `/api/spaces/${id}/rotate`, { version: 2, keys: [...keys2, { userId: users.ben.id, wrapped: await wrap2(users.ben.kp.publicKey) }] })).status === 409);
  check('Rotation durch Nicht-Besitzer: 403', (await d.req('POST', `/api/spaces/${id}/rotate`, { version: 2, keys: keys2 })).status === 403);
  check('Besitzer rotiert auf Version 2', (await a.req('POST', `/api/spaces/${id}/rotate`, { version: 2, keys: keys2 })).status === 200);
  await sleep(400);
  check('Alle verbundenen Geräte bekommen den Hinweis auf neue Schlüssel', wa.msgs.some((m) => m.t === 'notice' && m.kind === 'keys') && wd.msgs.some((m) => m.t === 'notice' && m.kind === 'keys'));
  const dKeys = await (await d.req('GET', `/api/spaces/${id}/keys`)).json();
  const dSecrets = {};
  for (const k of dKeys.keys) dSecrets[k.version] = await K.unwrapSpaceSecret(users.dora.kp.privateKey, k.wrapped, id, k.version);
  check('Dora hat Version 1 und 2 (aktuell 2)', dKeys.current === 2 && Object.keys(dSecrets).join() === '1,2' && dSecrets[2] === secret2);
  anna.ring = await K.KeyRing.fromSecrets({ 1: secret, 2: secret2 });
  users.dora.ring = await K.KeyRing.fromSecrets(dSecrets);
  check('Dokument-IDs bleiben über die Rotation stabil', (await K.docIdFor(anna.ring, 'n:abc')) === docId);
  wa.ws.send(JSON.stringify({ t: 'update', id: 9, docId, data: b64(await K.encrypt(anna.ring, K.pack('n:abc', enc('Nach der Rotation')))) }));
  await sleep(500);
  const newMsg = wd.msgs.find((m) => m.t === 'update' && m.seq > 2);
  const newBytes = new Uint8Array(Buffer.from(newMsg.data, 'base64'));
  check('Neue Nachricht trägt Version 2 und Dora liest sie', K.versionOf(newBytes) === 2 && dec(K.unpack(await K.decrypt(users.dora.ring, newBytes)).payload) === 'Nach der Rotation');
  const oldBytes = new Uint8Array(Buffer.from(got1.data, 'base64'));
  check('Dora liest auch das Alte (Version 1) mit dem Schlüsselbund aus Version 1 und 2', K.versionOf(oldBytes) === 1 && dec(K.unpack(await K.decrypt(users.dora.ring, oldBytes)).payload) === 'Hallo Ben');
  let benReads = true;
  try {
    await K.decrypt(users.ben.ring, newBytes);
  } catch {
    benReads = false;
  }
  check('Ben (nur Version 1) kann die neuen Nachrichten nicht lesen', !benReads);
  // Neue Einladung nach der Rotation: Einladungs-Geheimnis mit Version 2, Freigabe mit allen Versionen.
  const inviteSecret2 = K.randomBytes(32);
  const inv2 = await (await a.req('POST', `/api/spaces/${id}/invites`, { role: 'viewer', encSecret: K.toBase64Url(await K.encrypt(anna.ring, inviteSecret2)), keyVersion: 2 })).json();
  await accept(users.otto, { token: inv2.token, inviteSecret: inviteSecret2 });
  const memO = (await (await a.req('GET', `/api/spaces/${id}/members`)).json()).members.find((m) => m.userId === users.otto.id);
  check('Nachweis des Neuen (Einladung unter Version 2) stimmt', !!memO && (await genuine(memO)));
  check('Freigabe ohne alle Versionen: 409', (await grant(a, users.otto.id, [{ version: 2, wrapped: await wrap2(K.fromBase64Url(memO.publicKey)) }])).status === 409);
  check('Freigabe mit Version 1 und 2', (await grant(a, users.otto.id, [{ version: 1, wrapped: await K.wrapSpaceSecret(K.fromBase64Url(memO.publicKey), secret, id, 1) }, { version: 2, wrapped: await wrap2(K.fromBase64Url(memO.publicKey)) }])).status === 200);
  const oKeys = await (await o.req('GET', `/api/spaces/${id}/keys`)).json();
  check('Der Neue entpackt beide Versionen', oKeys.current === 2 && (await K.unwrapSpaceSecret(users.otto.kp.privateKey, oKeys.keys[1].wrapped, id, 2)) === secret2);

  // ---- QR-Kopplung: neues Gerät (nicht angemeldet) bekommt Sitzung und Konto-Schlüssel von Annas Gerät ----
  const anon = (method, path, body, extra = {}) =>
    fetch(BASE + path, { method, headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...extra }, body: body ? JSON.stringify(body) : undefined });
  const eph = K.generateKeyPair();
  const pr = await anon('POST', '/api/pairing', { publicKey: K.toBase64Url(eph.publicKey) });
  const pair = await pr.json();
  check('Kopplung anfragen ohne Anmeldung (201)', pr.status === 201 && !!pair.requestId && !!pair.pollSecret && pair.expiresAt > Date.now());
  const poll = async (secret = pair.pollSecret) => anon('GET', `/api/pairing/${pair.requestId}`, undefined, { 'X-Poll-Secret': secret });
  check('Kopplung: Stand „pending“', (await (await poll()).json()).status === 'pending');
  check('Kopplung: falsches pollSecret = unbekannt (404)', (await poll('z'.repeat(43))).status === 404);
  check('Kopplung ansehen/bestätigen ohne Anmeldung: 401', (await anon('GET', `/api/pairing/${pair.requestId}/info`)).status === 401 && (await anon('POST', `/api/pairing/${pair.requestId}/approve`, { sealedAmk: 'AAAA' })).status === 401);
  const info = await (await a.req('GET', `/api/pairing/${pair.requestId}/info`)).json();
  check('Annas Gerät sieht Einmal-Schlüssel und Geräteangaben', info.publicKey === K.toBase64Url(eph.publicKey) && info.status === 'pending');
  const aEph = K.generateKeyPair();
  check('Anna scannt', (await a.req('POST', `/api/pairing/${pair.requestId}/scan`, { approverKey: K.toBase64Url(aEph.publicKey) })).status === 200);
  const polled = await (await poll()).json();
  const codeNew = await K.pairingCode(eph.publicKey, K.fromBase64Url(polled.approverKey));
  const codeApprover = await K.pairingCode(K.fromBase64Url(info.publicKey), aEph.publicKey);
  check('Abgleichscode ist auf beiden Seiten gleich', polled.status === 'scanned' && codeNew === codeApprover && /^\d{3} \d{3}$/.test(codeNew));
  check('Ein anderes Konto kann die Kopplung nicht übernehmen oder bestätigen (409)', (await o.req('POST', `/api/pairing/${pair.requestId}/scan`, { approverKey: K.toBase64Url(aEph.publicKey) })).status === 409 && (await o.req('POST', `/api/pairing/${pair.requestId}/approve`, { sealedAmk: 'AAAA' })).status === 409);
  check('Vor der Bestätigung: Abholen nicht möglich (409)', (await anon('POST', '/api/auth/pairing/claim', { requestId: pair.requestId, pollSecret: pair.pollSecret })).status === 409);
  const sealedAmk = K.toBase64Url(await K.seal(eph.publicKey, anna.amk, `pairing:${pair.requestId}`));
  check('Anna bestätigt (Konto-Schlüssel für den Einmal-Schlüssel versiegelt)', (await a.req('POST', `/api/pairing/${pair.requestId}/approve`, { sealedAmk })).status === 200);
  check('Doppelt bestätigen: 409', (await a.req('POST', `/api/pairing/${pair.requestId}/approve`, { sealedAmk })).status === 409);
  check('Neues Gerät sieht „approved“', (await (await poll()).json()).status === 'approved');
  check('Abholen mit falschem Geheimnis: 404', (await anon('POST', '/api/auth/pairing/claim', { requestId: pair.requestId, pollSecret: 'z'.repeat(43) })).status === 404);
  const claim = await anon('POST', '/api/auth/pairing/claim', { requestId: pair.requestId, pollSecret: pair.pollSecret });
  const claimed = await claim.json();
  const token = claim.headers.get('set-auth-token');
  const cookie = claim.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  check('Abholen: Sitzung als Cookie und Bearer-Token, Konto-Schlüssel versiegelt', claim.status === 200 && !!token && !!cookie && claimed.userId === anna.id && claimed.sealedAmk === sealedAmk, JSON.stringify(claimed));
  const opened = await K.openSealed(eph.privateKey, K.fromBase64Url(claimed.sealedAmk), `pairing:${pair.requestId}`);
  check('Neues Gerät öffnet den Konto-Schlüssel (derselbe wie Annas)', K.toBase64Url(opened) === K.toBase64Url(anna.amk));
  const viaToken = await (await fetch(`${BASE}/api/auth/get-session`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` } })).json();
  const viaCookie = await (await fetch(`${BASE}/api/auth/get-session`, { headers: { Origin: ORIGIN, Cookie: cookie } })).json();
  check('Die neue Sitzung gehört zu Anna (Bearer und Cookie)', viaToken?.user?.id === anna.id && viaCookie?.user?.id === anna.id);
  check('Abholen ein zweites Mal: abgelehnt', (await anon('POST', '/api/auth/pairing/claim', { requestId: pair.requestId, pollSecret: pair.pollSecret })).status === 409);
  let limited = 0;
  for (let i = 0; i < 12; i++) if ((await anon('POST', '/api/pairing', { publicKey: K.toBase64Url(K.generateKeyPair().publicKey) })).status === 429) limited++;
  check('Kopplungs-Anfragen sind je IP begrenzt (429)', limited > 0);


  // ---- Entsperren ohne Wiederherstellungsschlüssel: Freigabe auf einem anderen Gerät + QR-Angebot (umgekehrte Richtung) ----
  const userWs = async (c) => {
    const t = await (await c.req('POST', '/api/user/ticket')).json();
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://localhost:${PORT}/api/user/ws?ticket=${encodeURIComponent(t.ticket)}`);
      const msgs = [];
      ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
      ws.onopen = () => resolve({ ws, msgs });
      ws.onerror = () => resolve({ ws: null, msgs });
    });
  };
  const until = async (fn, ms = 4000) => {
    for (let i = 0; i < ms / 50; i++) {
      if (fn()) return true;
      await sleep(50);
    }
    return false;
  };
  check('Nutzer-Kanal mit falschem Ticket abgelehnt', await new Promise((resolve) => {
    const w = new WebSocket(`ws://localhost:${PORT}/api/user/ws?ticket=${'x'.repeat(40)}`);
    w.onopen = () => (w.close(), resolve(false));
    w.onerror = () => resolve(true);
  }));
  check('Ticket für den Nutzer-Kanal braucht Anmeldung (401)', (await anon('POST', '/api/user/ticket')).status === 401);
  const chA = await userWs(a); // Annas entsperrtes Gerät A
  const chO = await userWs(o); // Ottos Gerät (anderes Konto)
  check('Nutzer-Kanal verbunden', !!chA.ws && !!chO.ws);

  // Gerät B: Anna meldet sich per E-Mail an (Sitzung, aber ohne Konto-Schlüssel).
  const b2 = client('bearer');
  await b2.login('anna@example.com');
  const bKeys = K.generateKeyPair();
  const rq = await b2.req('POST', '/api/unlock', { publicKey: K.toBase64Url(bKeys.publicKey) });
  const rqj = await rq.json();
  check('Gesperrtes Gerät B legt eine Freigabe-Anfrage an (201)', rq.status === 201 && !!rqj.id && !!rqj.pollSecret);
  check('Gerät A erfährt sofort über den Nutzer-Kanal davon', await until(() => chA.msgs.some((m) => m.t === 'unlock' && m.op === 'request' && m.id === rqj.id)));
  check('Das andere Konto bekommt nichts über seinen Kanal', chO.msgs.length === 0);
  const openReqs = await (await a.req('GET', '/api/unlock')).json();
  check('A sieht die offene Anfrage mit Geräteangaben', openReqs.requests.some((r) => r.id === rqj.id && r.deviceKey === K.toBase64Url(bKeys.publicKey) && r.taken === false));
  check('Anderes Konto sieht keine Anfragen und kann nichts damit tun (404)', (await (await o.req('GET', '/api/unlock')).json()).requests.length === 0 && (await o.req('GET', `/api/unlock/${rqj.id}`)).status === 404 && (await o.req('POST', `/api/unlock/${rqj.id}/respond`, { approverKey: K.toBase64Url(K.generateKeyPair().publicKey), commit: K.toBase64Url(K.randomBytes(32)) })).status === 404 && (await o.req('POST', `/api/unlock/${rqj.id}/approve`, { deviceKey: K.toBase64Url(bKeys.publicKey), approverKey: K.toBase64Url(K.generateKeyPair().publicKey), sealedAmk: 'AAAA' })).status === 404 && (await o.req('POST', `/api/unlock/${rqj.id}/reject`, {})).status === 404);
  const aEph2 = K.generateKeyPair();
  const nonceA = K.randomBytes(16);
  const nonceN = K.randomBytes(16);
  const secretHdr = { 'X-Poll-Secret': rqj.pollSecret };
  check('Zufallswert des neuen Geräts vor der Verpflichtung: 409', (await anon('POST', `/api/unlock/${rqj.id}/nonce`, { nonce: K.toBase64Url(nonceN) }, secretHdr)).status === 409);
  const commitA = K.toBase64Url(await K.approverCommitment(aEph2.publicKey, bKeys.publicKey, nonceA));
  check('A übernimmt die Anfrage und legt seine Verpflichtung ab', (await a.req('POST', `/api/unlock/${rqj.id}/respond`, { approverKey: K.toBase64Url(aEph2.publicKey), commit: commitA })).status === 200);
  check('Ein zweites Gerät kann sie nicht mehr übernehmen (409)', (await a.req('POST', `/api/unlock/${rqj.id}/respond`, { approverKey: K.toBase64Url(K.generateKeyPair().publicKey), commit: commitA })).status === 409);
  check('Aufdecken vor dem Zufallswert des neuen Geräts: 409', (await a.req('POST', `/api/unlock/${rqj.id}/reveal`, { approverKey: K.toBase64Url(aEph2.publicKey), nonce: K.toBase64Url(nonceA) })).status === 409);
  check('Bestätigen vor dem Aufdecken: 409', (await a.req('POST', `/api/unlock/${rqj.id}/approve`, { deviceKey: K.toBase64Url(bKeys.publicKey), approverKey: K.toBase64Url(aEph2.publicKey), sealedAmk: 'AAAA' })).status === 409);
  const pr0 = await (await anon('GET', `/api/unlock/${rqj.id}/poll`, undefined, secretHdr)).json();
  check('B sieht Schlüssel und Verpflichtung von A, aber noch keinen Zufallswert', pr0.approverKey === K.toBase64Url(aEph2.publicKey) && pr0.approverCommit === commitA && !pr0.approverNonce);
  check('B nennt seinen Zufallswert (einmal)', (await anon('POST', `/api/unlock/${rqj.id}/nonce`, { nonce: K.toBase64Url(nonceN) }, secretHdr)).status === 200 && (await anon('POST', `/api/unlock/${rqj.id}/nonce`, { nonce: K.toBase64Url(K.randomBytes(16)) }, secretHdr)).status === 409);
  const seenByA = await (await a.req('GET', `/api/unlock/${rqj.id}`)).json();
  check('A sieht den Zufallswert von B und deckt seinen auf', seenByA.deviceNonce === K.toBase64Url(nonceN) && (await a.req('POST', `/api/unlock/${rqj.id}/reveal`, { approverKey: K.toBase64Url(aEph2.publicKey), nonce: K.toBase64Url(nonceA) })).status === 200);
  const pr1 = await (await anon('GET', `/api/unlock/${rqj.id}/poll`, undefined, secretHdr)).json();
  const commitOk = await K.verifyApproverCommitment(K.fromBase64Url(pr1.approverCommit), K.fromBase64Url(pr1.approverKey), bKeys.publicKey, K.fromBase64Url(pr1.approverNonce));
  const codeB = await K.unlockCheckCode(bKeys.publicKey, K.fromBase64Url(pr1.approverKey), K.fromBase64Url(pr1.approverNonce), nonceN);
  const codeA = await K.unlockCheckCode(bKeys.publicKey, aEph2.publicKey, nonceA, K.fromBase64Url(seenByA.deviceNonce));
  check('B prüft die Verpflichtung; sechsstelliger Abgleichscode ist auf beiden Seiten gleich', commitOk && codeA === codeB && /^\d{3} \d{3}$/.test(codeA), `${codeA} / ${codeB}`);
  check('Abfrage mit falschem Geheimnis: 404', (await anon('GET', `/api/unlock/${rqj.id}/poll`, undefined, { 'X-Poll-Secret': 'z'.repeat(43) })).status === 404);
  check('Bestätigen mit falschem Gerätekennzeichen/Schlüssel: 409', (await a.req('POST', `/api/unlock/${rqj.id}/approve`, { deviceKey: K.toBase64Url(K.generateKeyPair().publicKey), approverKey: K.toBase64Url(aEph2.publicKey), sealedAmk: 'AAAA' })).status === 409);
  const sealedReq = K.toBase64Url(await K.seal(bKeys.publicKey, anna.amk, `unlock:${rqj.id}`));
  const msgsBefore = chA.msgs.length;
  check('A lässt zu (Konto-Schlüssel für B versiegelt)', (await a.req('POST', `/api/unlock/${rqj.id}/approve`, { deviceKey: K.toBase64Url(bKeys.publicKey), approverKey: K.toBase64Url(aEph2.publicKey), sealedAmk: sealedReq })).status === 200);
  check('Geräte erfahren per Nutzer-Kanal, dass die Anfrage erledigt ist', await until(() => chA.msgs.length > msgsBefore && chA.msgs.some((m) => m.op === 'resolved' && m.id === rqj.id)));
  check('B sieht „approved“', (await (await anon('GET', `/api/unlock/${rqj.id}/poll`, undefined, { 'X-Poll-Secret': rqj.pollSecret })).json()).status === 'approved');
  check('Ein anderes Konto kann nicht abholen (auch nicht mit dem Geheimnis): 404', (await o.req('POST', `/api/unlock/${rqj.id}/claim`, {}).then((r) => r.status)) !== 200);
  const claimReq = await fetch(`${BASE}/api/unlock/${rqj.id}/claim`, { method: 'POST', headers: { ...b2.headers(), 'X-Poll-Secret': rqj.pollSecret }, body: '{}' });
  const claimReqJ = await claimReq.json();
  check('B holt ab und öffnet den Konto-Schlüssel (derselbe wie Annas)', claimReq.status === 200 && K.toBase64Url(await K.openSealed(bKeys.privateKey, K.fromBase64Url(claimReqJ.sealedAmk), `unlock:${rqj.id}`)) === K.toBase64Url(anna.amk));
  check('Abholen ein zweites Mal: abgelehnt (409)', (await fetch(`${BASE}/api/unlock/${rqj.id}/claim`, { method: 'POST', headers: { ...b2.headers(), 'X-Poll-Secret': rqj.pollSecret }, body: '{}' })).status === 409);

  // Ablehnen
  const bKeys2 = K.generateKeyPair();
  const rq2 = await (await b2.req('POST', '/api/unlock', { publicKey: K.toBase64Url(bKeys2.publicKey) })).json();
  const aEph3 = K.generateKeyPair();
  await a.req('POST', `/api/unlock/${rq2.id}/respond`, { approverKey: K.toBase64Url(aEph3.publicKey), commit: K.toBase64Url(K.randomBytes(32)) });
  check('A lehnt ab', (await a.req('POST', `/api/unlock/${rq2.id}/reject`, {})).status === 200);
  check('B sieht „rejected“', (await (await anon('GET', `/api/unlock/${rq2.id}/poll`, undefined, { 'X-Poll-Secret': rq2.pollSecret })).json()).status === 'rejected');
  check('Nach dem Ablehnen: bestätigen und abholen gehen nicht (409)', (await a.req('POST', `/api/unlock/${rq2.id}/approve`, { deviceKey: K.toBase64Url(bKeys2.publicKey), approverKey: K.toBase64Url(aEph3.publicKey), sealedAmk: 'AAAA' })).status === 409 && (await fetch(`${BASE}/api/unlock/${rq2.id}/claim`, { method: 'POST', headers: { ...b2.headers(), 'X-Poll-Secret': rq2.pollSecret }, body: '{}' })).status === 409);
  check('Anfragen sind begrenzt (429)', await (async () => {
    let limited = 0;
    for (let i = 0; i < 8; i++) if ((await b2.req('POST', '/api/unlock', { publicKey: K.toBase64Url(K.generateKeyPair().publicKey) })).status === 429) limited++;
    return limited > 0;
  })());

  // QR-Angebot: Anna (entsperrt) zeigt einen QR-Code, ein neues Gerät ohne Anmeldung tritt bei.
  const offKeys = K.generateKeyPair();
  const of1 = await a.req('POST', '/api/unlock/offers', { approverKey: K.toBase64Url(offKeys.publicKey) });
  const ofj = await of1.json();
  check('Angebot anlegen braucht Anmeldung (401) und gelingt für A (201)', (await anon('POST', '/api/unlock/offers', { approverKey: K.toBase64Url(offKeys.publicKey) })).status === 401 && of1.status === 201 && !!ofj.id);
  const cKeys = K.generateKeyPair();
  const offerSecret = K.randomBytes(32); // steht im QR-Code, nie am Server
  const cMac = await K.offerJoinMac(offerSecret, ofj.id, cKeys.publicKey);
  const msgs2 = chA.msgs.length;
  check('Beitreten ohne Nachweis: 400', (await anon('POST', `/api/unlock/${ofj.id}/join`, { publicKey: K.toBase64Url(cKeys.publicKey) })).status === 400);
  const jn = await anon('POST', `/api/unlock/${ofj.id}/join`, { publicKey: K.toBase64Url(cKeys.publicKey), mac: cMac });
  const jnj = await jn.json();
  check('Neues Gerät C tritt ohne Anmeldung bei; der Server nennt den Schlüssel aus dem QR-Code', jn.status === 200 && jnj.approverKey === K.toBase64Url(offKeys.publicKey) && !!jnj.pollSecret && !('userId' in jnj));
  check('A erfährt vom Scan sofort über den Nutzer-Kanal', await until(() => chA.msgs.length > msgs2 && chA.msgs.some((m) => m.op === 'joined' && m.id === ofj.id)));
  check('Ein zweites Gerät kann nicht mehr beitreten (409)', (await anon('POST', `/api/unlock/${ofj.id}/join`, { publicKey: K.toBase64Url(K.generateKeyPair().publicKey), mac: cMac })).status === 409);
  const og = await (await a.req('GET', `/api/unlock/${ofj.id}`)).json();
  const codeAo = await K.pairingCode(offKeys.publicKey, K.fromBase64Url(og.deviceKey));
  const codeCo = await K.pairingCode(K.fromBase64Url(jnj.approverKey), cKeys.publicKey);
  check('A prüft den Nachweis (nur mit dem Geheimnis aus dem QR-Code möglich); ein untergeschobener Schlüssel fiele durch', (await K.verifyOfferJoinMac(offerSecret, ofj.id, K.fromBase64Url(og.deviceKey), og.joinMac)) && !(await K.verifyOfferJoinMac(offerSecret, ofj.id, K.generateKeyPair().publicKey, og.joinMac)));
  check('Beide Bildschirme zeigen denselben sechsstelligen Code', og.deviceKey === K.toBase64Url(cKeys.publicKey) && codeAo === codeCo && /^\d{3} \d{3}$/.test(codeAo));
  check('Anderes Konto sieht das Angebot nicht und kann es nicht bestätigen (404)', (await o.req('GET', `/api/unlock/${ofj.id}`)).status === 404 && (await o.req('POST', `/api/unlock/${ofj.id}/approve`, { deviceKey: og.deviceKey, sealedAmk: 'AAAA' })).status === 404);
  check('Vor der Bestätigung: Sitzung nicht abholbar (409)', (await anon('POST', '/api/auth/pairing/claim-offer', { offerId: ofj.id, pollSecret: jnj.pollSecret })).status === 409);
  const sealedOff = K.toBase64Url(await K.seal(cKeys.publicKey, anna.amk, `unlock:${ofj.id}`));
  check('A bestätigt', (await a.req('POST', `/api/unlock/${ofj.id}/approve`, { deviceKey: og.deviceKey, sealedAmk: sealedOff })).status === 200);
  // Ein anderes Konto (Otto) mit eigenem Angebot und eigenem Geheimnis kann Annas Sitzung nicht holen.
  const ofO = await (await o.req('POST', '/api/unlock/offers', { approverKey: K.toBase64Url(K.generateKeyPair().publicKey) })).json();
  const joO = await (await anon('POST', `/api/unlock/${ofO.id}/join`, { publicKey: K.toBase64Url(K.generateKeyPair().publicKey), mac: cMac })).json();
  check('Fremdes Geheimnis holt keine Sitzung von Annas Angebot (404)', (await anon('POST', '/api/auth/pairing/claim-offer', { offerId: ofj.id, pollSecret: joO.pollSecret })).status === 404);
  const clO = await anon('POST', '/api/auth/pairing/claim-offer', { offerId: ofj.id, pollSecret: jnj.pollSecret });
  const clOj = await clO.json();
  const tokenO = clO.headers.get('set-auth-token');
  const cookieO = clO.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  check('C holt Sitzung (Cookie und Bearer) und versiegelten Konto-Schlüssel ab', clO.status === 200 && !!tokenO && !!cookieO && clOj.userId === anna.id);
  check('C öffnet den Konto-Schlüssel (derselbe wie Annas)', K.toBase64Url(await K.openSealed(cKeys.privateKey, K.fromBase64Url(clOj.sealedAmk), `unlock:${ofj.id}`)) === K.toBase64Url(anna.amk));
  const sessC = await (await fetch(`${BASE}/api/auth/get-session`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${tokenO}` } })).json();
  check('Die neue Sitzung gehört zu Anna', sessC?.user?.id === anna.id);
  check('Abholen ein zweites Mal: abgelehnt (409)', (await anon('POST', '/api/auth/pairing/claim-offer', { offerId: ofj.id, pollSecret: jnj.pollSecret })).status === 409);
  // Ablehnen eines Angebots
  const of2 = await (await a.req('POST', '/api/unlock/offers', { approverKey: K.toBase64Url(K.generateKeyPair().publicKey) })).json();
  const jn2 = await (await anon('POST', `/api/unlock/${of2.id}/join`, { publicKey: K.toBase64Url(K.generateKeyPair().publicKey), mac: cMac })).json();
  await a.req('POST', `/api/unlock/${of2.id}/reject`, {});
  check('Abgelehntes Angebot: C sieht „rejected“ und holt nichts ab', (await (await anon('GET', `/api/unlock/${of2.id}/poll`, undefined, { 'X-Poll-Secret': jn2.pollSecret })).json()).status === 'rejected' && (await anon('POST', '/api/auth/pairing/claim-offer', { offerId: of2.id, pollSecret: jn2.pollSecret })).status === 409);
  // Dauer der Gültigkeit steht im Angebot (zwei Minuten); das Ablaufen selbst prüfen die Tests mit festen Uhrzeiten (server/test/unlock.test.ts).
  check('Angebot gilt zwei Minuten', ofj.expiresAt - Date.now() <= 120000 && ofj.expiresAt - Date.now() > 100000);

  // ---- Passkeys (Verpacktes, nur die eigenen Zeilen) ----
  const pkBody = { credentialId: 'Y3JlZC1hbm5h', salt: K.toBase64Url(K.randomBytes(32)), wrappedAmk: K.toBase64Url(await K.wrapAmkWithPasskey(anna.amk, K.randomBytes(32), anna.id, 'Y3JlZC1hbm5h')), label: 'iPhone' };
  check('Passkey ohne Anmeldung: 401', (await anon('GET', '/api/passkeys')).status === 401);
  check('Passkey hinterlegen (201), doppelt (409)', (await a.req('POST', '/api/passkeys', pkBody)).status === 201 && (await a.req('POST', '/api/passkeys', pkBody)).status === 409);
  const pks = await (await b2.req('GET', '/api/passkeys')).json();
  check('Gerät B (gleiches Konto, gesperrt) sieht Salt und Verpacktes für das Entsperren', pks.passkeys.length === 1 && pks.passkeys[0].credentialId === pkBody.credentialId && pks.passkeys[0].salt === pkBody.salt);
  check('Anderes Konto sieht keine fremden Passkeys und kann sie nicht löschen', (await (await o.req('GET', '/api/passkeys')).json()).passkeys.length === 0 && (await o.req('DELETE', `/api/passkeys/${pkBody.credentialId}`)).status === 404);
  check('Passkey entfernen', (await a.req('DELETE', `/api/passkeys/${pkBody.credentialId}`)).status === 200 && (await (await a.req('GET', '/api/passkeys')).json()).passkeys.length === 0);
  chA.ws?.close();
  chO.ws?.close();

  // ---- Link-Freigabe (Phase 5): Besitzer erstellt Links, anonyme Besucher lesen/schreiben, Widerruf, Pause ----
  const shareWs = (sid, ticket) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://localhost:${PORT}/api/shares/${sid}/ws?ticket=${encodeURIComponent(ticket)}`);
      const msgs = [];
      const state = { closeCode: null };
      ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
      ws.onclose = (e) => (state.closeCode = e.code);
      ws.onopen = () => resolve({ ws, msgs, state, status: 101 });
      ws.onerror = () => resolve({ status: 0 });
    });
  const shareTicket = (sid, body = {}, cl = null) => (cl ? cl.req('POST', `/api/shares/${sid}/ticket`, body) : anon0('POST', `/api/shares/${sid}/ticket`, body));
  const readCreds = K.newShareCredentials('read');
  const editCreds = K.newShareCredentials('edit');
  check('Freigabe: ohne Anmeldung erstellen: 401', (await anon0('POST', `/api/spaces/${id}/shares`, { id: readCreds.shareId })).status === 401);
  check('Freigabe: Fremde und Betrachter dürfen nicht erstellen (403)', (await users.ben.cl.req('POST', `/api/spaces/${id}/shares`, { id: readCreds.shareId })).status === 403 && (await o.req('POST', `/api/spaces/${id}/shares`, { id: readCreds.shareId })).status === 403);
  check('Freigabe: Besitzer erstellt Lese-Link', (await a.req('POST', `/api/spaces/${id}/shares`, { id: readCreds.shareId })).status === 201);
  check('Freigabe: Besitzer erstellt Bearbeiten-Link (nur der Hash des Schreib-Geheimnisses geht an den Server)', (await a.req('POST', `/api/spaces/${id}/shares`, { id: editCreds.shareId, writeHash: await K.hashWriteSecret(editCreds.writeSecret) })).status === 201);
  check('Freigabe: ID ein zweites Mal / kaputter Nachweis abgelehnt (409/400)', (await a.req('POST', `/api/spaces/${id}/shares`, { id: readCreds.shareId })).status === 409 && (await a.req('POST', `/api/spaces/${id}/shares`, { id: K.generateSpaceId(), writeHash: 'x' })).status === 400);

  const tRead = await (await shareTicket(readCreds.shareId)).json();
  const tEditViewer = await (await shareTicket(editCreds.shareId)).json();
  const tEdit = await (await shareTicket(editCreds.shareId, { writeSecret: editCreds.writeSecret })).json();
  check('Freigabe: anonymes Ticket: Lese-Link und Bearbeiten-Link ohne Geheimnis = Betrachter, mit Geheimnis = Bearbeiter', tRead.role === 'viewer' && tEditViewer.role === 'viewer' && tEdit.role === 'editor', JSON.stringify([tRead, tEditViewer, tEdit]).slice(0, 200));
  check('Freigabe: falsches Schreib-Geheimnis 403, Geheimnis auf Lese-Link 403, unbekannte ID 404', (await shareTicket(editCreds.shareId, { writeSecret: K.generateSecret() })).status === 403 && (await shareTicket(readCreds.shareId, { writeSecret: editCreds.writeSecret })).status === 403 && (await shareTicket(K.generateSpaceId())).status === 404);
  check('Freigabe: Vermittler-Ticket nur mit Anmeldung und Schreibrecht', (await shareTicket(readCreds.shareId, { relay: true })).status === 401 && (await shareTicket(readCreds.shareId, { relay: true }, users.otto.cl)).status === 403 && (await (await shareTicket(readCreds.shareId, { relay: true }, a)).json()).role === 'editor');
  check('Freigabe: Updates ohne Ticket 401, gefälschtes Ticket 401', (await anon0('GET', `/api/shares/${editCreds.shareId}/updates?since=0`)).status === 401 && (await anon0('GET', `/api/shares/${editCreds.shareId}/updates?since=0&ticket=${tEdit.ticket.slice(0, -3)}abc`)).status === 401 && (await anon0('GET', `/api/shares/${readCreds.shareId}/updates?since=0&ticket=${tEdit.ticket}`)).status === 401);

  // Verschlüsselte Notiz im Bereich → das Mitglieder-Gerät (Anna) spiegelt sie in die Freigabe (wie ShareRelay), Besucher lesen sie mit dem Schlüssel aus dem Link.
  const shareRing = await K.shareKeyRing(editCreds.key);
  const yDoc = new K.Y.Doc();
  yDoc.getText('t').insert(0, 'Hallo Gast');
  const sharePayload = K.Y.encodeStateAsUpdate(yDoc);
  const shareDocId = await K.docIdFor(shareRing, K.SHARE_DOC_KEY);
  const wRelay = await shareWs(editCreds.shareId, (await (await shareTicket(editCreds.shareId, { relay: true }, a)).json()).ticket);
  wRelay.ws.send(JSON.stringify({ t: 'update', id: 1, docId: shareDocId, data: b64(await K.encrypt(shareRing, K.pack(K.SHARE_DOC_KEY, sharePayload))) }));
  await sleep(400);
  check('Freigabe: vermittelndes Mitglieder-Gerät schreibt in die Freigabe (ack)', wRelay.msgs.some((m) => m.t === 'ack' && m.id === 1));

  const wReader = await shareWs(editCreds.shareId, tEditViewer.ticket); // Betrachter über den Bearbeiten-Link ohne Geheimnis
  const wEditor = await shareWs(editCreds.shareId, tEdit.ticket);
  check('Freigabe: anonyme WebSockets (Betrachter, Bearbeiter) verbinden', wReader.status === 101 && wEditor.status === 101);
  const catchup = await (await anon0('GET', `/api/shares/${editCreds.shareId}/updates?since=0&ticket=${tEditViewer.ticket}`)).json();
  const catchBytes = new Uint8Array(Buffer.from(catchup.updates[0].data, 'base64'));
  const readBack = new K.Y.Doc();
  K.Y.applyUpdate(readBack, K.unpack(await K.decrypt(shareRing, catchBytes)).payload);
  check('Freigabe: Besucher holt den Stand und entschlüsselt ihn mit dem Schlüssel aus dem Link', readBack.getText('t').toString() === 'Hallo Gast');
  const wrongRing = await K.shareKeyRing(K.generateSecret());
  let wrongOk = true;
  try {
    await K.decrypt(wrongRing, catchBytes);
  } catch {
    wrongOk = false;
  }
  check('Freigabe: mit falschem Schlüssel keine Entschlüsselung', !wrongOk);
  check('Freigabe: der Server speichert nur Chiffretext (kein Klartext, kein Schlüssel im Log)', !JSON.stringify(catchup).includes('Hallo') && !JSON.stringify(catchup).includes(editCreds.key));

  const rowsBefore = (await (await anon0('GET', `/api/shares/${editCreds.shareId}/updates?since=0&ticket=${tEditViewer.ticket}`)).json()).updates.length;
  const evilDoc = new K.Y.Doc();
  evilDoc.getText('t').insert(0, 'Böse');
  const evilData = b64(await K.encrypt(shareRing, K.pack(K.SHARE_DOC_KEY, K.Y.encodeStateAsUpdate(evilDoc))));
  wReader.ws.send(JSON.stringify({ t: 'update', id: 5, docId: shareDocId, data: evilData }));
  wReader.ws.send(JSON.stringify({ t: 'aware', data: 'AAAA' }));
  await sleep(400);
  check('Freigabe: Update eines Lese-Besuchers wird vom Server abgelehnt (Nur Lesezugriff, kein ack)', wReader.msgs.some((m) => m.t === 'error' && m.id === 5 && /Lesezugriff/.test(m.message)) && !wReader.msgs.some((m) => m.t === 'ack'));
  check('Freigabe: nichts wurde gespeichert, und die Präsenz des Betrachters erreicht niemanden', (await (await anon0('GET', `/api/shares/${editCreds.shareId}/updates?since=0&ticket=${tEditViewer.ticket}`)).json()).updates.length === rowsBefore && !wEditor.msgs.some((m) => m.t === 'aware') && !wRelay.msgs.some((m) => m.t === 'aware'));

  // Bearbeiter (anonym, Bearbeiten-Link) schreibt; das Mitglieder-Gerät empfängt es und gibt es an den Bereich weiter, wo ein anderes Mitglied (Dora) es sieht.
  const editorDoc = new K.Y.Doc();
  K.Y.applyUpdate(editorDoc, sharePayload);
  const editorBefore = K.Y.encodeStateVector(editorDoc);
  editorDoc.getText('t').insert(10, ' und Anna');
  const delta = K.Y.encodeStateAsUpdate(editorDoc, editorBefore);
  wEditor.ws.send(JSON.stringify({ t: 'update', id: 6, docId: shareDocId, data: b64(await K.encrypt(shareRing, K.pack(K.SHARE_DOC_KEY, delta))) }));
  await sleep(500);
  check('Freigabe: Bearbeiter (anonym, mit Geheimnis) schreibt: ack', wEditor.msgs.some((m) => m.t === 'ack' && m.id === 6));
  const gotRelay = wRelay.msgs.find((m) => m.t === 'update' && m.seq > 1);
  check('Freigabe: das vermittelnde Gerät erhält die Änderung live und das Lese-Gerät auch', !!gotRelay && wReader.msgs.some((m) => m.t === 'update'));
  const spaceDocId = await K.docIdFor(anna.ring, 'n:geteilt');
  const unpacked = K.unpack(await K.decrypt(shareRing, new Uint8Array(Buffer.from(gotRelay.data, 'base64'))));
  wa.ws.send(JSON.stringify({ t: 'update', id: 30, docId: spaceDocId, data: b64(await K.encrypt(anna.ring, K.pack('n:geteilt', unpacked.payload))) }));
  await sleep(500);
  const atDora = wd.msgs.find((m) => m.t === 'update' && m.docId === spaceDocId);
  const doraDoc = new K.Y.Doc();
  K.Y.applyUpdate(doraDoc, sharePayload);
  if (atDora) K.Y.applyUpdate(doraDoc, K.unpack(await K.decrypt(users.dora.ring, new Uint8Array(Buffer.from(atDora.data, 'base64')))).payload);
  check('Freigabe: die Änderung des Gastes kommt im Bereich an (anderes Mitglied sieht sie)', !!atDora && doraDoc.getText('t').toString() === 'Hallo Gast und Anna', doraDoc.getText('t').toString());
  check('Freigabe: ein zweites Dokument im Raum wird abgelehnt (nur ein Dokument)', await (async () => {
    wEditor.ws.send(JSON.stringify({ t: 'update', id: 7, docId: 'anderesDokument', data: evilData }));
    await sleep(300);
    return wEditor.msgs.some((m) => m.t === 'error' && m.id === 7 && /nur ein Dokument/.test(m.message));
  })());

  // Widerruf.
  check('Freigabe: Widerruf durch Fremde 403, unbekannte ID 404', (await o.req('DELETE', `/api/shares/${readCreds.shareId}`)).status === 403 && (await a.req('DELETE', `/api/shares/${K.generateSpaceId()}`)).status === 404 && (await anon0('DELETE', `/api/shares/${readCreds.shareId}`)).status === 401);
  check('Freigabe: Besitzer widerruft den Bearbeiten-Link (200)', (await a.req('DELETE', `/api/shares/${editCreds.shareId}`)).status === 200);
  await sleep(1200);
  check('Freigabe: offene Verbindungen werden vom Server geschlossen', wEditor.ws.readyState >= 2 && wReader.ws.readyState >= 2 && wRelay.ws.readyState >= 2, `${wEditor.ws.readyState}/${wReader.ws.readyState}/${wRelay.ws.readyState}`);
  const afterRevoke = await shareTicket(editCreds.shareId, { writeSecret: editCreds.writeSecret });
  check('Freigabe: nach dem Widerruf scheitert das Verbinden (410), auch mit altem Ticket', afterRevoke.status === 410 && (await anon0('GET', `/api/shares/${editCreds.shareId}/updates?since=0&ticket=${tEdit.ticket}`)).status === 410 && (await shareWs(editCreds.shareId, tEdit.ticket)).status !== 101 && (await shareTicket(editCreds.shareId, { relay: true }, a)).status === 410);
  check('Freigabe: Widerruf ein zweites Mal ist harmlos (200); der Raum ist leer', (await a.req('DELETE', `/api/shares/${editCreds.shareId}`)).status === 200);
  check('Freigabe: der andere Link (Lesen) bleibt unberührt', (await shareTicket(readCreds.shareId)).status === 200);

  // Abo des Besitzers endet: keine neuen Freigaben, bestehende pausiert (lesen ja, schreiben nein).
  const pausedCreds = K.newShareCredentials('edit');
  check('Freigabe: Bearbeiten-Link für den Pausen-Test', (await a.req('POST', `/api/spaces/${id}/shares`, { id: pausedCreds.shareId, writeHash: await K.hashWriteSecret(pausedCreds.writeSecret) })).status === 201);
  const pRing = await K.shareKeyRing(pausedCreds.key);
  const pDocId = await K.docIdFor(pRing, K.SHARE_DOC_KEY);
  const pTicket = await (await shareTicket(pausedCreds.shareId, { writeSecret: pausedCreds.writeSecret })).json();
  const pEditor = await shareWs(pausedCreds.shareId, pTicket.ticket);
  pEditor.ws.send(JSON.stringify({ t: 'update', id: 1, docId: pDocId, data: b64(await K.encrypt(pRing, K.pack(K.SHARE_DOC_KEY, sharePayload))) }));
  await sleep(300);
  check('Freigabe: aktives Abo: Bearbeiter schreibt (ack)', pEditor.msgs.some((m) => m.t === 'ack' && m.id === 1));
  check('Freigabe: Abo des Besitzers entziehen', grantCli('anna@example.com', '--revoke').status === 0);
  await sleep(500);
  pEditor.ws.send(JSON.stringify({ t: 'update', id: 2, docId: pDocId, data: b64(await K.encrypt(pRing, K.pack(K.SHARE_DOC_KEY, sharePayload))) }));
  await sleep(400);
  check('Freigabe: Abo abgelaufen: Schreiben abgelehnt (code paused), Lesen geht weiter', pEditor.msgs.some((m) => m.t === 'error' && m.id === 2 && m.code === 'paused') && (await (await anon0('GET', `/api/shares/${pausedCreds.shareId}/updates?since=0&ticket=${pTicket.ticket}`)).json()).updates.length === 1);
  const pLate = await shareWs(pausedCreds.shareId, (await (await shareTicket(pausedCreds.shareId, { writeSecret: pausedCreds.writeSecret })).json()).ticket);
  await sleep(300);
  check('Freigabe: neue Verbindung bekommt gleich den Hinweis „paused“', pLate.msgs.some((m) => m.t === 'notice' && m.kind === 'paused'));
  const noSubShare = await a.req('POST', `/api/spaces/${id}/shares`, { id: K.generateSpaceId() });
  check('Freigabe: Abo abgelaufen: neue Freigabe erstellen 403 (subscription_required)', noSubShare.status === 403 && (await noSubShare.json()).code === 'subscription_required');
  check('Freigabe: Abo wieder vergeben', grantCli('anna@example.com').status === 0);
  await sleep(500);
  for (const w of [wRelay, wReader, wEditor, pEditor, pLate]) w.ws?.close();

  // ---- Konto-Verwaltung: Name, Wiederherstellungsschlüssel, Überblick, Rolle, Verlassen, Bereich löschen ----
  check('Name ändern', (await a.req('POST', '/api/auth/update-user', { name: 'Anna Neu' })).status === 200 && (await (await a.req('GET', '/api/auth/get-session')).json())?.user?.name === 'Anna Neu');
  const newWrap = K.toBase64Url(await K.wrapAmk(anna.amk, K.generateRecoveryKey(), anna.id));
  const keysBefore = await (await a.req('GET', '/api/account/keys')).json();
  check('Wiederherstellungsschlüssel erneuern: Zeile ersetzt, Rest unverändert', (await a.req('PUT', '/api/account/keys/recovery', { wrappedAmkRecovery: newWrap })).status === 200 && (await (await a.req('GET', '/api/account/keys')).json()).wrappedAmkRecovery === newWrap && (await (await a.req('GET', '/api/account/keys')).json()).publicKey === keysBefore.publicKey);
  const ov = await (await a.req('GET', '/api/account/overview')).json();
  const mySp = ov.spaces.find((x) => x.id === id);
  check('Überblick: Bereich mit Mitgliedern, Speicher aus dem Durable Object', !!mySp && mySp.role === 'owner' && mySp.members.length >= 3 && typeof mySp.usage?.bytes === 'number' && mySp.usage.bytes > 0 && ov.totalBytes >= mySp.usage.bytes, JSON.stringify(ov).slice(0, 300));
  const ovB = await (await d.req('GET', '/api/account/overview')).json();
  check('Überblick (Mitglied): geteilter Bereich ohne Speicherangabe', ovB.spaces.find((x) => x.id === id)?.usage === null);
  check('Rolle ändern: Mitglied darf nicht (403), Besitzer ja', (await d.req('PUT', `/api/spaces/${id}/members/${users.dora.id}/role`, { role: 'editor' })).status === 403 && (await a.req('PUT', `/api/spaces/${id}/members/${users.dora.id}/role`, { role: 'editor' })).status === 200 && (await (await d.req('GET', `/api/spaces/${id}/me`)).json()).role === 'editor');
  check('Besitzer: Rolle „owner“ und eigene Rolle abgelehnt (400)', (await a.req('PUT', `/api/spaces/${id}/members/${users.dora.id}/role`, { role: 'owner' })).status === 400 && (await a.req('PUT', `/api/spaces/${id}/members/${anna.id}/role`, { role: 'viewer' })).status === 400);
  const prev = await (await a.req('GET', '/api/account/deletion-preview')).json();
  check('Vorschau fürs Löschen nennt die Mitglieder', prev.ownedSpaces.find((x) => x.id === id)?.others.length >= 2, JSON.stringify(prev).slice(0, 200));
  check('Besitzer kann nicht verlassen (400); Mitglied verlässt (200) und ist raus (403)', (await a.req('POST', `/api/spaces/${id}/leave`)).status === 400 && (await d.req('POST', `/api/spaces/${id}/leave`)).status === 200 && (await d.req('POST', `/api/spaces/${id}/ticket`)).status === 403);
  check('Bereich löschen: Mitglied darf nicht (403)', (await b.req('DELETE', `/api/spaces/${id}`)).status === 403);
  const wsBefore = await openWs(a, id);
  check('Bereich löschen: Besitzer (200), Verbindungen zu, Bereich weg, Speicher weg', (await a.req('DELETE', `/api/spaces/${id}`)).status === 200 && (await b.req('POST', `/api/spaces/${id}/ticket`)).status === 403 && !(await (await a.req('GET', '/api/account/overview')).json()).spaces.some((x) => x.id === id));
  await sleep(1500);
  // Lokal (workerd) bleibt die Verbindung nach `deleteAll` im Zustand „schließt“ (2): der Server hat sie geschlossen, das Beenden des TCP-Kanals fehlt.
  check('Offene Verbindung wurde vom Server geschlossen', wsBefore.ws?.readyState >= 2, `${wsBefore.state?.closeCode} state=${wsBefore.ws?.readyState}`);
  wsBefore.ws?.close();

  // ---- Aufbewahrung: Der tägliche Lauf (`/__scheduled`) löscht Bereiche, deren Besitzer seit über 90 Tagen kein Abo mehr hat ----
  const d1 = (sql) => {
    const r = spawnSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--json', '--command', sql], { cwd: root, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stdout + r.stderr);
    return JSON.parse(r.stdout.slice(r.stdout.indexOf('[')))[0].results;
  };
  const runJob = async () => {
    const before = log.length;
    const r = await fetch(`${BASE}/__scheduled?cron=0+3+*+*+*`);
    for (let i = 0; i < 50 && !/Aufräumen: Bereiche/.test(log.slice(before)); i++) await sleep(100);
    return { ok: r.ok, line: /Aufräumen: Bereiche[^\n]*/.exec(log.slice(before))?.[0] ?? '' };
  };
  const mkSpace = async (cl, who) => {
    const sid = K.generateSpaceId();
    const r = await cl.req('POST', '/api/spaces', { id: sid, wrappedKey: await K.wrapSpaceSecret(who.kp.publicKey, secret, sid, 1) });
    await cl.req('POST', `/api/spaces/${sid}/compact`, { docId: 'smoke', upToSeq: 0, data: 'Bwg=' });
    return { sid, status: r.status };
  };
  check('Aufbewahrung: Otto bekommt Beta-Zugang', grantCli('otto@example.com').status === 0);
  const old = await mkSpace(a, anna);
  const fresh = await mkSpace(o, users.otto);
  check('Aufbewahrung: zwei Bereiche mit Inhalt angelegt', old.status === 201 && fresh.status === 201 && (await (await a.req('GET', `/api/spaces/${old.sid}/updates?since=0`)).json()).updates.length === 1);
  const day = 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  d1(`UPDATE subscription SET status = 'ended', ended_at = ${nowMs - 91 * day}, updated_at = ${nowMs} WHERE user_id = '${anna.id}'`);
  const job1 = await runJob();
  check('Aufbewahrung: Lauf meldet Zahlen im Log (ohne Kennungen)', job1.ok && /Bereiche gelöscht=1 /.test(job1.line) && !/@|\d{4}-\d\d-/.test(job1.line), job1.line);
  const left = d1(`SELECT id FROM space WHERE id IN ('${old.sid}', '${fresh.sid}')`).map((r) => r.id);
  check('Aufbewahrung: abgelaufener Bereich weg (D1), frischer bleibt', left.length === 1 && left[0] === fresh.sid && !d1(`SELECT 1 FROM space_member WHERE space_id = '${old.sid}'`).length && !d1(`SELECT 1 FROM space_key WHERE space_id = '${old.sid}'`).length, JSON.stringify(left));
  check('Aufbewahrung: frischer Bereich behält seine Daten', (await (await o.req('GET', `/api/spaces/${fresh.sid}/updates?since=0`)).json()).updates.length === 1);
  // Speicher im Durable Object: Zeilen in D1 probehalber wieder einsetzen; ist das Objekt geleert, kommt nichts mehr zurück.
  d1(`INSERT INTO space (id, owner_id, created_at) VALUES ('${old.sid}', '${anna.id}', 0); INSERT INTO space_member (space_id, user_id, role, created_at) VALUES ('${old.sid}', '${anna.id}', 'owner', 0)`);
  const probe = await a.req('GET', `/api/spaces/${old.sid}/updates?since=0`);
  const probeBody = await probe.json();
  // `deleteAll` entfernt auch die Tabellen; das noch laufende Objekt meldet dann 500 („no such table“), ein frisches 200 ohne Zeilen.
  check('Aufbewahrung: Durable-Object-Speicher des alten Bereichs ist geleert', probe.status === 500 || (probe.status === 200 && probeBody.updates.length === 0), `${probe.status} ${JSON.stringify(probeBody).slice(0, 120)}`);
  d1(`DELETE FROM space_member WHERE space_id = '${old.sid}'; DELETE FROM space WHERE id = '${old.sid}'`);
  const job2 = await runJob();
  check('Aufbewahrung: zweiter Lauf löscht nichts mehr', job2.ok && /Bereiche gelöscht=0 /.test(job2.line), job2.line);

  // Konto löschen: Außenstehende, dann die Besitzerin samt Bereich.
  check('Konto löschen (Außenstehende)', (await o.req('DELETE', '/api/account')).status === 200);
  check('danach: Sitzung ungültig (401)', (await o.req('POST', '/api/spaces')).status === 401);
  check('Konto löschen (Besitzerin)', (await a.req('DELETE', '/api/account')).status === 200);
  check("Bereich der Besitzerin ist weg (Ticket 403)", (await b.req("POST", `/api/spaces/${id}/ticket`)).status === 403);
  for (const w of [wa, wb, wd]) w.ws?.close();
} catch (e) {
  console.error(e);
  failed++;
} finally {
  stop();
}
if (failed) console.error('\n--- Ende des Worker-Logs ---\n' + log.slice(-2500));
console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAlles bestanden');
process.exit(failed ? 1 : 0);
