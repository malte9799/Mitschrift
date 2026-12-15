import { isTauri } from './index';

/**
 * Speichert eine Datei „wie ein Download“. Im Browser ein unsichtbarer Download-Link; in der App (WebKit/WebView2)
 * tut `<a download>` mit Blob-URLs nichts – dort öffnet sich stattdessen der Speichern-Dialog des Systems.
 * Gibt `false` zurück, wenn der Dialog abgebrochen wurde.
 */
export async function saveFile(data: Blob, filename: string): Promise<boolean> {
  if (isTauri) {
    const [{ save }, { writeFile }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')]);
    const ext = /\.([a-z0-9]+)$/i.exec(filename)?.[1];
    const path = await save({ defaultPath: filename, filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined });
    if (!path) return false;
    await writeFile(path, new Uint8Array(await data.arrayBuffer()));
    return true;
  }
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
