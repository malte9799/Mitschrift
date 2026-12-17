import { useSyncExternalStore } from 'react';
import { isTauri } from '@/platform';
import { alertDialog } from '@/ui/Dialog';
import type { Update } from '@tauri-apps/plugin-updater';

/**
 * Updates der Desktop-App (Tauri-Updater).
 *
 * Woher: `latest.json` im neuesten GitHub-Release (gebaut von .github/workflows/release.yml). Jede Update-Datei
 * ist signiert; die App nimmt nur an, was zum öffentlichen Schlüssel in tauri.conf.json passt.
 * Wann: kurz nach dem Start, danach alle paar Stunden, und über „Nach Updates suchen …“.
 * Installiert wird nur auf Klick; neu gestartet erst, wenn man es will – nie mitten im Tippen.
 * Die Web-App braucht das nicht: Sie holt sich neue Versionen selbst (pwaUpdate.ts).
 */

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'available'; version: string; notes?: string }
  | { kind: 'downloading'; version: string; progress: number | null }
  | { kind: 'ready'; version: string }
  | { kind: 'error'; version: string; message: string };

const FIRST_CHECK_AFTER = 8_000;
const CHECK_EVERY = 6 * 60 * 60 * 1000;
/** Mit „Später“ ausgeblendet – bis zum nächsten Start bzw. bis eine noch neuere Version kommt. */
let dismissed: string | null = null;

let state: UpdateState = { kind: 'idle' };
let pending: Update | null = null;
let checking = false;
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Seite der Release-Notizen auf GitHub. */
export const releaseNotesUrl = (version: string) => `https://github.com/malte9799/Mitschrift/releases/tag/v${version}`;

/** Sucht nach einer neuen Version. `manual`: auch melden, dass alles aktuell ist (oder was schiefging). */
export async function checkForUpdates({ manual = false } = {}) {
  if (!isTauri || checking) return;
  if (state.kind === 'downloading' || state.kind === 'ready') {
    if (manual) {
      dismissed = null;
      set({ ...state });
    }
    return;
  }
  checking = true;
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) {
      if (manual) await alertDialog('Mitschrift ist auf dem neuesten Stand.');
      return;
    }
    pending = update;
    if (manual) dismissed = null;
    if (dismissed === update.version) return;
    set({ kind: 'available', version: update.version, notes: update.body ?? undefined });
  } catch (e) {
    if (!manual) return;
    // Neue Version ist veröffentlicht, aber für dieses System noch nicht fertig gebaut (oder der Build fehlt) – kein Fehler.
    if (isMissingPlatform(e)) await alertDialog('Eine neue Version wird gerade noch für dein System gebaut. Versuche es in ein paar Minuten noch einmal.');
    else await alertDialog(`Konnte nicht nach Updates suchen. Bist du online?\n\n${String(e)}`);
  } finally {
    checking = false;
  }
}

/** Fehler des Updaters, wenn latest.json kein Paket für dieses System enthält. */
export function isMissingPlatform(e: unknown): boolean {
  return /fallback platforms|platforms` object|platform .* not found/i.test(String(e));
}

/** Lädt die neue Version herunter und installiert sie (wirksam nach dem Neustart). */
export async function installUpdate() {
  if (!pending || state.kind === 'downloading') return;
  const version = pending.version;
  let total = 0;
  let loaded = 0;
  set({ kind: 'downloading', version, progress: null });
  try {
    await pending.downloadAndInstall((ev) => {
      if (ev.event === 'Started') total = ev.data.contentLength ?? 0;
      else if (ev.event === 'Progress') {
        loaded += ev.data.chunkLength;
        set({ kind: 'downloading', version, progress: total ? Math.min(1, loaded / total) : null });
      }
    });
    set({ kind: 'ready', version });
  } catch (e) {
    set({ kind: 'error', version, message: String(e) });
  }
}

export async function restartApp() {
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}

/** „Später“: Hinweis für diese Version ausblenden (die fertig geladene wird beim nächsten Start ohnehin aktiv). */
export function dismissUpdate() {
  if (state.kind !== 'idle') dismissed = state.version;
  set({ ...state });
}

export function isDismissed(s: UpdateState) {
  return s.kind !== 'idle' && dismissed === s.version;
}

let started = false;

/** Einmal beim Start der App aufrufen. */
export function initAppUpdates() {
  if (!isTauri || started) return;
  started = true;
  window.setTimeout(() => void checkForUpdates(), FIRST_CHECK_AFTER);
  window.setInterval(() => void checkForUpdates(), CHECK_EVERY);
}

/** Nur Dev-Server: Hinweis im Browser durchspielen – `__updateDemo()` in der Konsole. */
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __updateDemo: () => void }).__updateDemo = () => {
    dismissed = null;
    set({ kind: 'available', version: '9.9.9' });
    pending = {
      version: '9.9.9',
      downloadAndInstall: async (cb: (ev: unknown) => void) => {
        cb({ event: 'Started', data: { contentLength: 100 } });
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 250));
          cb({ event: 'Progress', data: { chunkLength: 10 } });
        }
      },
    } as unknown as Update;
  };
}
