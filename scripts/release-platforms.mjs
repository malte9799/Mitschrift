#!/usr/bin/env node
/**
 * Welche Systeme ein Release braucht und welche ihm noch fehlen – gemeinsam für den Workflow „Release“ und `release:mac`.
 *
 *   node scripts/release-platforms.mjs missing latest.json          fehlende Systeme (mac windows linux), leer = vollständig
 *   node scripts/release-platforms.mjs matrix latest.json <runner>  Build-Matrix (JSON) nur für die fehlenden Systeme
 *
 * Ohne latest.json (Datei fehlt oder `-`) fehlt alles.
 */
import { existsSync, readFileSync } from 'node:fs';

/** Pro System die Schlüssel in latest.json, ohne die installierte Apps dort kein Update fänden. */
export const PLATFORMS = {
  mac: ['darwin-aarch64', 'darwin-x86_64'],
  windows: ['windows-x86_64'],
  linux: ['linux-x86_64'],
};

/** Alle Pflicht-Schlüssel in latest.json. */
export const REQUIRED = Object.values(PLATFORMS).flat();

/** Fehlende Systeme in fester Reihenfolge (mac, windows, linux). */
export function missingSystems(latest) {
  return Object.entries(PLATFORMS)
    .filter(([, keys]) => keys.some((k) => !latest?.platforms?.[k]))
    .map(([name]) => name);
}

/** Fehlende Schlüssel in latest.json (für Meldungen). */
export function missingPlatforms(latest) {
  return REQUIRED.filter((p) => !latest?.platforms?.[p]);
}

/** Build-Matrix für tauri-action. macOS baut universal (Apple Silicon und Intel in einem Paket). */
export function buildMatrix(systems, macRunner = 'macos-latest') {
  const all = {
    mac: { system: 'mac', runner: macRunner, args: '--target universal-apple-darwin' },
    windows: { system: 'windows', runner: 'windows-latest', args: '' },
    linux: { system: 'linux', runner: 'ubuntu-22.04', args: '' },
  };
  return systems.map((s) => all[s]);
}

function readLatest(file) {
  if (!file || file === '-' || !existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, file, runner] = process.argv.slice(2);
  const missing = missingSystems(readLatest(file));
  if (cmd === 'missing') console.log(missing.join(' '));
  else if (cmd === 'matrix') console.log(JSON.stringify(buildMatrix(missing, runner || undefined)));
  else {
    console.error('Aufruf: release-platforms.mjs missing|matrix <latest.json> [mac-runner]');
    process.exit(2);
  }
}
