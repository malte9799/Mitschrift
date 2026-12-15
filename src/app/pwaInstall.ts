import { useSyncExternalStore } from 'react';
import { isTauri } from '@/platform';

/**
 * Installation als Web-App (PWA): Chromium liefert ein Install-Ereignis, das wir für den eigenen Knopf
 * aufheben; Safari kann nur über sein eigenes Menü installieren (dafür gibt es eine Anleitung).
 */

/** Chromiums Install-Ereignis (nicht in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Schon beim Laden des Moduls lauschen – das Ereignis kommt oft, bevor die Seitenleiste steht.
let deferred: BeforeInstallPromptEvent | null = null;
// In der App (Tauri) oder als installierte Web-App ist Mitschrift schon „installiert“.
let installed =
  isTauri ||
  (typeof window !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true));
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // eigener Knopf statt Browser-Leiste
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    emit();
  });
}

export type PwaState = 'installed' | 'prompt' | 'none';

export function usePwaState(): PwaState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (installed ? 'installed' : deferred ? 'prompt' : 'none'),
  );
}

/** Zeigt den Install-Dialog des Browsers. `true`, wenn installiert wurde. */
export async function promptPwaInstall(): Promise<boolean> {
  const ev = deferred;
  if (!ev) return false;
  deferred = null; // prompt() geht nur einmal pro Ereignis
  emit();
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  if (outcome === 'accepted') {
    installed = true;
    emit();
  }
  return outcome === 'accepted';
}

/** Anleitung, wenn der Browser keinen eigenen Install-Dialog anbietet. */
export function pwaHint(): string {
  const ua = navigator.userAgent;
  const isSafari = /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR/.test(ua);
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  if (ios) return 'Tippe in Safari auf „Teilen“ und dann auf „Zum Home-Bildschirm“.';
  if (isSafari) return 'Wähle in Safari „Ablage“ → „Zum Dock hinzufügen“.';
  if (import.meta.env.DEV) return 'Im Dev-Server nicht installierbar (kein Service Worker). Zum Testen: npm run build && npm run preview';
  if (/Firefox\//.test(ua) && !/Android/.test(ua)) return 'Firefox kann Web-Apps am Computer nicht installieren – öffne Mitschrift dafür in Chrome, Edge oder Safari.';
  return 'Installiere über das Menü des Browsers: „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.';
}
