#!/usr/bin/env node
/**
 * Beta-Zugang (Abo ohne Zahlung) vergeben oder entziehen – lokal oder in der Produktion.
 *
 *   pnpm --filter mitschrift-sync-server grant name@example.com            # lokal vergeben
 *   pnpm --filter mitschrift-sync-server grant name@example.com --remote   # Produktion vergeben
 *   pnpm --filter mitschrift-sync-server grant name@example.com --revoke [--remote]
 *   pnpm --filter mitschrift-sync-server grant --list [--remote]
 *   (--persist-to <Ordner>: andere lokale D1, z. B. für den Rauchtest)
 *
 * Schreibt direkt in die Tabelle `subscription` (D1) per `wrangler d1 execute`. Das Konto muss existieren (einmal angemeldet).
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const persist = args.includes('--persist-to') ? args[args.indexOf('--persist-to') + 1] : null;
const email = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--persist-to');
const remote = flag('--remote');
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');

function sql(command) {
  const out = execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'DB', remote ? '--remote' : '--local', ...(persist ? ['--persist-to', persist] : []), '--json', '--command', command], {
    cwd: serverDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return JSON.parse(out.slice(out.indexOf('[')));
}

const fail = (m) => (console.error(m), process.exit(1));
const where = remote ? 'Produktion' : 'lokal';

if (flag('--list')) {
  const [r] = sql(
    `SELECT u.email, s.provider, s.plan, s.status, s.current_period_end, s.ended_at FROM subscription s LEFT JOIN "user" u ON u.id = s.user_id ORDER BY u.email`,
  );
  console.table(r.results);
  process.exit(0);
}

if (!email || !/^[^\s'"\;%]+@[^\s'"\;%]+\.[^\s'"\;%]+$/.test(email)) fail('Aufruf: grant <email> [--revoke] [--remote]  |  grant --list [--remote]');

const now = Date.now();
const who = `(SELECT id FROM "user" WHERE lower(email) = lower('${email}'))`;
const stmt = flag('--revoke')
  ? `UPDATE subscription SET status = 'ended', ended_at = ${now}, updated_at = ${now} WHERE provider = 'beta' AND user_id = ${who} RETURNING user_id`
  : `INSERT INTO subscription (user_id, provider, plan, status, cancel_at_period_end, updated_at)
     SELECT id, 'beta', 'beta', 'active', 0, ${now} FROM "user" WHERE lower(email) = lower('${email}')
     ON CONFLICT (user_id) DO UPDATE SET provider = 'beta', plan = 'beta', status = 'active', current_period_end = NULL,
       cancel_at_period_end = 0, ended_at = NULL, updated_at = excluded.updated_at
     RETURNING user_id`;
const [res] = sql(stmt);
if (!res?.results?.length) fail(flag('--revoke') ? `Kein Beta-Zugang für ${email} (${where}) gefunden.` : `Kein Konto mit ${email} (${where}) gefunden – erst einmal anmelden.`);
console.log(`${flag('--revoke') ? 'Beta-Zugang entzogen' : 'Beta-Zugang vergeben'}: ${email} (${where})`);
