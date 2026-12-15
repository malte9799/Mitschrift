import { useEffect, useState } from 'react';

/** Wo die Desktop-Versionen liegen (GitHub-Releases, gebaut von .github/workflows/release.yml). */
export const RELEASES_URL = 'https://github.com/malte9799/Mitschrift/releases/latest';
const API_URL = 'https://api.github.com/repos/malte9799/Mitschrift/releases/latest';

export type DesktopPlatform = 'mac' | 'windows' | 'linux';

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface LatestRelease {
  version: string;
  assets: ReleaseAsset[];
}

/** Welche Dateien je System angeboten werden – die erste passende ist der Hauptdownload. */
const PATTERNS: Record<DesktopPlatform, { pattern: RegExp; label: string }[]> = {
  mac: [{ pattern: /\.dmg$/i, label: 'Für macOS laden' }],
  windows: [
    { pattern: /-setup\.exe$/i, label: 'Für Windows laden' },
    { pattern: /\.msi$/i, label: 'MSI-Paket' },
  ],
  linux: [
    { pattern: /\.AppImage$/i, label: 'AppImage laden' },
    { pattern: /\.deb$/i, label: '.deb (Debian, Ubuntu)' },
    { pattern: /\.rpm$/i, label: '.rpm (Fedora, openSUSE)' },
  ],
};

export function downloadsFor(release: LatestRelease | null, platform: DesktopPlatform) {
  return PATTERNS[platform].flatMap(({ pattern, label }) => {
    const asset = release?.assets.find((a) => pattern.test(a.name));
    return asset ? [{ ...asset, label }] : [];
  });
}

let cached: Promise<LatestRelease | null> | null = null;

/** Neuestes Release (einmal pro Sitzung geladen). `null`, wenn GitHub nicht erreichbar ist. */
function loadLatest(): Promise<LatestRelease | null> {
  cached ??= fetch(API_URL, { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((data: { tag_name?: string; assets?: { name: string; browser_download_url: string; size: number }[] } | null) =>
      data?.assets
        ? {
            version: (data.tag_name ?? '').replace(/^v/, ''),
            assets: data.assets.map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size })),
          }
        : null,
    )
    .catch(() => null)
    .then((r) => {
      if (!r) cached = null; // beim nächsten Öffnen nochmal versuchen
      return r;
    });
  return cached;
}

/** `undefined` = lädt noch, `null` = nicht erreichbar. */
export function useLatestRelease(enabled: boolean) {
  const [release, setRelease] = useState<LatestRelease | null | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void loadLatest().then((r) => alive && setRelease(r));
    return () => {
      alive = false;
    };
  }, [enabled]);
  return release;
}
