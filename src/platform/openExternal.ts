import { isTauri } from './index';

/** Öffnet eine Adresse im Standard-Browser. In der App über das Opener-Plugin – `window.open` tut dort nichts. */
export async function openExternal(url: string) {
  if (isTauri) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
