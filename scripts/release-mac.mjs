#!/usr/bin/env node
/**
 * Notfallweg: macOS lokal bauen, wenn der macOS-Build auf GitHub nicht klappt (z. B. keine Runner frei). Baut die App
 * universal (Apple Silicon + Intel), lädt DMG und Update-Paket in den Entwurf und trägt macOS in latest.json ein.
 * Veröffentlicht wird nicht hier, sondern im Workflow „Release“: danach von Hand starten (das Skript nennt den Befehl);
 * er sieht, dass nichts mehr fehlt, und veröffentlicht ohne neuen Build.
 *
 *   pnpm release:mac                 bauen und hochladen
 *   pnpm release:mac --skip-build    vorhandenen Build hochladen (z. B. nach einem abgebrochenen Upload)
 *   pnpm release:mac --tag v1.2.3    anderes Release als das der Version in package.json (zum Testen)
 *
 * Gebaut wird der Stand dieses Checkouts; er muss der Commit des Tags sein: `git fetch --tags && git switch --detach v<version>`.
 *
 * Braucht: `gh` (angemeldet), Rust-Targets aarch64-apple-darwin und x86_64-apple-darwin, den Signierschlüssel
 * ~/.tauri/mitschrift.key (oder TAURI_SIGNING_PRIVATE_KEY). Der Schlüssel wird nur an den Tauri-Build übergeben.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { missingSystems } from './release-platforms.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

/**
 * Code-Signing-Zertifikat im Schlüsselbund (einmalig anlegen): Schlüsselbundverwaltung → Zertifikatsassistent →
 * Zertifikat erstellen, Name „Mitschrift Code Signing“, Identitätstyp „Selbst signierter Stamm“, Zertifikattyp
 * „Codesignierung“. Das Zertifikat darf nie wechseln, sonst gelten die Freigaben der Nutzer nicht mehr.
 * Anderes Zertifikat (z. B. Developer ID): APPLE_SIGNING_IDENTITY setzen.
 */
const SIGNING_CERT = 'Mitschrift Code Signing';

/** Plattform-Schlüssel in latest.json, die das universelle Paket bedient (wie tauri-action). */
export const DARWIN_KEYS = ['darwin-aarch64', 'darwin-x86_64', 'darwin-universal', 'darwin-aarch64-app', 'darwin-x86_64-app', 'darwin-universal-app'];

/** macOS-Einträge in latest.json setzen, alles andere unverändert lassen. */
export function mergeDarwin(latest, url, signature) {
  const platforms = { ...(latest.platforms ?? {}) };
  for (const key of DARWIN_KEYS) platforms[key] = { signature, url };
  return { ...latest, platforms };
}

const die = (msg) => {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
};
const sh = (cmd, a, opts = {}) => execFileSync(cmd, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();
const gh = (...a) => sh('gh', a);
const ghJson = (...a) => JSON.parse(gh('api', ...a));

async function main() {
  const root = sh('git', ['rev-parse', '--show-toplevel']);
  process.chdir(root);
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const tag = opt('--tag') ?? `v${version}`;
  const repo = gh('repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner');
  console.log(`Mitschrift ${version} → Release ${tag} (${repo})`);

  // Release finden – Entwürfe gibt es nur in der Liste, nicht unter releases/tags/…. Den Tag legt der Workflow vor dem
  // Entwurf an, daher trägt der Entwurf ihn.
  const release = ghJson(`repos/${repo}/releases?per_page=50`).find((r) => r.tag_name === tag);
  if (!release) die(`Kein Release ${tag}. Erst die Version auf main mergen – der Workflow „Release“ legt es an.`);
  if (!release.draft) console.warn(`\n! ${tag} ist schon veröffentlicht – macOS wird darin ersetzt.`);

  // Gebaut wird der Stand dieses Checkouts: muss der Commit des Tags sein und darf keine Änderungen haben.
  sh('git', ['fetch', '--quiet', 'origin', `refs/tags/${tag}:refs/tags/${tag}`, '--force']);
  const tagCommit = sh('git', ['rev-parse', `${tag}^{commit}`]);
  const head = sh('git', ['rev-parse', 'HEAD']);
  if (tagCommit !== head) die(`${tag} zeigt auf ${tagCommit.slice(0, 7)}, hier ist ${head.slice(0, 7)}. Erst \`git switch --detach ${tag}\`.`);
  if (sh('git', ['status', '--porcelain', '--untracked-files=no'])) die('Es gibt ungespeicherte Änderungen – das wäre nicht der Stand des Releases.');

  const bundle = join('src-tauri', 'target', 'universal-apple-darwin', 'release', 'bundle');
  const dmg = join(bundle, 'dmg', `Mitschrift_${version}_universal.dmg`);
  const tar = join(bundle, 'macos', 'Mitschrift.app.tar.gz');

  if (!flag('--skip-build')) {
    const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=6144', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '' };
    if (!env.TAURI_SIGNING_PRIVATE_KEY) {
      const keyFile = join(homedir(), '.tauri', 'mitschrift.key');
      if (!existsSync(keyFile)) die(`Signierschlüssel fehlt (${keyFile}). Ohne ihn nehmen installierte Apps das Update nicht an.`);
      env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(keyFile, 'utf8');
    }
    // Feste Signatur statt ad hoc: macOS merkt sich Ordnerzugriffe für eine App über ihre Signatur. Ad hoc signiert ist
    // jedes Update eine neue App und fragt alles erneut ab. Für den Schlüsselbund genügt ein selbst signiertes Zertifikat
    // nicht (ohne Team-ID gilt die Freigabe nur für einen Build) – deshalb nutzt die Mac-App ihn nicht (secret_file.rs).
    if (!env.APPLE_SIGNING_IDENTITY) {
      const ids = sh('security', ['find-identity', '-p', 'codesigning']);
      if (ids.includes(`"${SIGNING_CERT}"`)) env.APPLE_SIGNING_IDENTITY = SIGNING_CERT;
      else console.warn(`\n! Zertifikat „${SIGNING_CERT}“ fehlt – Build wird ad hoc signiert, macOS fragt nach dem Update erneut nach den Ordnern.`);
    }
    if (env.APPLE_SIGNING_IDENTITY) console.log(`Signiere mit „${env.APPLE_SIGNING_IDENTITY}“.`);
    console.log('\nBaue universal (Apple Silicon + Intel) …');
    const t = Date.now();
    const r = spawnSync('pnpm', ['tauri', 'build', '--target', 'universal-apple-darwin'], { stdio: 'inherit', env });
    if (r.status !== 0) die('Build fehlgeschlagen.');
    console.log(`Gebaut in ${Math.round((Date.now() - t) / 1000)} s.`);
  }
  for (const f of [dmg, tar, `${tar}.sig`]) if (!existsSync(f)) die(`Datei fehlt: ${f} – ohne --skip-build bauen.`);

  // Dateien unter den Namen hochladen, die auch tauri-action verwendet (gleichnamige vorher löschen).
  const tmp = mkdtempSync(join(tmpdir(), 'mitschrift-release-'));
  const upload = (file, name) => {
    const copy = join(tmp, name);
    copyFileSync(file, copy);
    const old = ghJson(`repos/${repo}/releases/${release.id}/assets?per_page=100`).find((a) => a.name === name);
    if (old) gh('api', '-X', 'DELETE', `repos/${repo}/releases/assets/${old.id}`);
    const type = name.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    const asset = JSON.parse(
      gh('api', '-X', 'POST', '-H', `Content-Type: ${type}`, '--input', copy, `https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`),
    );
    console.log(`  ↑ ${name}`);
    return asset;
  };

  try {
    console.log('\nLade hoch …');
    upload(dmg, `Mitschrift_${version}_universal.dmg`);
    const pkg = upload(tar, `Mitschrift_${version}_universal.app.tar.gz`);
    upload(`${tar}.sig`, `Mitschrift_${version}_universal.app.tar.gz.sig`);
    const signature = readFileSync(`${tar}.sig`, 'utf8').trim();
    const url = `https://api.github.com/repos/${repo}/releases/assets/${pkg.id}`;

    // latest.json des Entwurfs um macOS ergänzen. Fehlt sie noch, beginnt sie mit macOS; die Builds auf GitHub
    // (tauri-action) führen ihre Einträge später mit dem Vorhandenen zusammen.
    const asset = ghJson(`repos/${repo}/releases/${release.id}/assets?per_page=100`).find((a) => a.name === 'latest.json');
    const latest = asset
      ? JSON.parse(gh('api', '-H', 'Accept: application/octet-stream', `repos/${repo}/releases/assets/${asset.id}`))
      : { version, notes: '', pub_date: new Date().toISOString(), platforms: {} };
    const merged = mergeDarwin(latest, url, signature);
    writeFileSync(join(tmp, 'latest.src.json'), JSON.stringify(merged, null, 2));
    upload(join(tmp, 'latest.src.json'), 'latest.json');

    const missing = missingSystems(merged);
    if (missing.length) console.log(`\n✓ macOS hochgeladen. Noch offen: ${missing.join(', ')} – der Workflow „Release“ baut das von Hand gestartet nach und veröffentlicht dann:`);
    else console.log('\n✓ macOS hochgeladen, alle Systeme sind da. Veröffentlichen mit:');
    console.log(`  gh workflow run release.yml --repo ${repo} --ref main`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => die(e.stderr?.toString() || e.message));
