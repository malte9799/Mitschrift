import { describe, expect, it } from 'vitest';
// @ts-expect-error – reines JS-Skript ohne Typen
import { DARWIN_KEYS, mergeDarwin } from './release-mac.mjs';
// @ts-expect-error – reines JS-Skript ohne Typen
import { buildMatrix, missingPlatforms, missingSystems } from './release-platforms.mjs';

const ci = {
  version: '1.0.0',
  notes: '',
  pub_date: '2026-12-17T15:15:07.492Z',
  platforms: {
    'windows-x86_64': { signature: 'w', url: 'https://api.github.com/repos/o/r/releases/assets/1' },
    'linux-x86_64': { signature: 'l', url: 'https://api.github.com/repos/o/r/releases/assets/2' },
  },
};

describe('release:mac – latest.json', () => {
  it('trägt alle macOS-Schlüssel ein und lässt Windows/Linux unverändert', () => {
    const m = mergeDarwin(ci, 'https://api.github.com/repos/o/r/releases/assets/9', 'sig');
    for (const k of DARWIN_KEYS) expect(m.platforms[k]).toEqual({ signature: 'sig', url: 'https://api.github.com/repos/o/r/releases/assets/9' });
    expect(m.platforms['windows-x86_64']).toEqual(ci.platforms['windows-x86_64']);
    expect(m.version).toBe('1.0.0');
    expect(ci.platforms).not.toHaveProperty('darwin-aarch64'); // Eingabe bleibt unverändert
  });
});

describe('release-platforms', () => {
  it('nennt fehlende Systeme und Schlüssel', () => {
    expect(missingSystems(ci)).toEqual(['mac']);
    expect(missingPlatforms(ci)).toEqual(['darwin-aarch64', 'darwin-x86_64']);
    expect(missingSystems(mergeDarwin(ci, 'u', 's'))).toEqual([]);
    expect(missingSystems(null)).toEqual(['mac', 'windows', 'linux']);
    expect(missingSystems({ platforms: { 'darwin-aarch64': {} } })).toEqual(['mac', 'windows', 'linux']); // halbes macOS zählt nicht
  });
  it('baut nur, was fehlt', () => {
    expect(buildMatrix(['mac'], 'macos-15-intel')).toEqual([{ system: 'mac', runner: 'macos-15-intel', args: '--target universal-apple-darwin' }]);
    expect(buildMatrix(missingSystems(null)).map((m: { runner: string }) => m.runner)).toEqual(['macos-latest', 'windows-latest', 'ubuntu-22.04']);
    expect(buildMatrix([])).toEqual([]);
  });
});
