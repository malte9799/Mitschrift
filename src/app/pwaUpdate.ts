import { registerSW } from 'virtual:pwa-register';

/** Wie oft bei offener App nach einer neuen Version gefragt wird. */
const CHECK_EVERY = 30 * 60 * 1000;
/** So lange ohne Eingabe, bevor neu geladen wird – länger als das Speichern verzögert (Editor 300 ms + 400 ms). */
const IDLE_BEFORE_RELOAD = 2500;

/** So lange darf der Service Worker nach einem neuen Build auf dem Server brauchen, bevor er entfernt wird. */
const STUCK_AFTER = 90 * 1000;
/** Merkt sich (je Tab), für welchen Build schon zurückgesetzt wurde – kein Neuladen in Schleife. */
const RESET_KEY = 'mitschrift:sw-reset-for';

let reloading = false;
let stuckTimer: number | undefined;

/**
 * Neue Version laden, sobald es nicht stört: sofort, wenn die App im Hintergrund ist,
 * sonst nach einer kurzen Pause ohne Tippen/Klicken – so sind ausstehende Änderungen schon gespeichert.
 */
function reloadWhenIdle() {
  if (reloading) return;
  reloading = true;
  const reload = () => window.location.reload();
  if (document.visibilityState === 'hidden') return reload();
  let timer = window.setTimeout(reload, IDLE_BEFORE_RELOAD);
  const postpone = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(reload, IDLE_BEFORE_RELOAD);
  };
  for (const ev of ['keydown', 'input', 'pointerdown', 'compositionstart']) window.addEventListener(ev, postpone, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && reload());
}

/** Build, den der Server gerade ausliefert (/version.json, am Service Worker vorbei). */
async function serverBuild(): Promise<string | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const { build } = (await res.json()) as { build?: unknown };
    return typeof build === 'string' ? build : null;
  } catch {
    return null;
  }
}

/**
 * Service Worker abmelden und seine Caches löschen, dann neu laden: Die Seite kommt danach direkt vom Server.
 * Notizen liegen in IndexedDB bzw. im gewählten Ordner, nicht im Cache-Speicher – sie bleiben unberührt.
 */
async function resetServiceWorker(build: string) {
  if (reloading || sessionStorage.getItem(RESET_KEY) === build) return;
  sessionStorage.setItem(RESET_KEY, build);
  const registrations = await navigator.serviceWorker.getRegistrations().catch(() => []);
  await Promise.all(registrations.map((r) => r.unregister().catch(() => false)));
  const keys = await caches.keys().catch(() => [] as string[]);
  await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
  reloadWhenIdle();
}

/**
 * Liegt auf dem Server ein neuerer Build, sollte der Service Worker ihn gleich übernehmen (onNeedReload).
 * Hängt er fest – etwa weil sich der neue in Safari nicht installiert –, bliebe die App sonst für immer
 * auf dem alten Stand. Nach STUCK_AFTER wird er deshalb entfernt.
 */
async function checkServerBuild(registration: ServiceWorkerRegistration | undefined) {
  if (!navigator.onLine || reloading || stuckTimer !== undefined) return;
  const build = await serverBuild();
  if (!build || build === __BUILD_ID__) return;
  void registration?.update().catch(() => undefined);
  stuckTimer = window.setTimeout(() => void resetServiceWorker(build), STUCK_AFTER);
}

/**
 * Service Worker registrieren und Updates schnell übernehmen. Ohne das liefert er die App aus dem
 * Cache und zeigt eine neue Version erst beim übernächsten Laden – in der installierten App oft noch später.
 */
export function initPwaUpdates() {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = () => {
        if (navigator.onLine && !reloading) void registration.update().catch(() => undefined);
        void checkServerBuild(registration);
      };
      check();
      // Beim Zurückkehren zur App (Fenster/Tab wieder aktiv) und regelmäßig nachsehen.
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      window.addEventListener('focus', check);
      window.setInterval(check, CHECK_EVERY);
    },
    // Neuer Service Worker hat übernommen (skipWaiting) – Seite neu laden, aber nicht mitten im Tippen.
    onNeedReload: reloadWhenIdle,
    // Registrierung gescheitert: trotzdem prüfen, ob ein alter Service Worker noch eine alte Version ausliefert.
    onRegisterError: () => void checkServerBuild(undefined),
  });
}
