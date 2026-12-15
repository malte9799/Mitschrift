import { isTauri } from './index';

/** Läuft auf einem Mac? Dort gibt es die Vorschau-App (Preview). */
export const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform);

/** Nur in der App möglich: Datei als Kopie in den Temp-Ordner legen und mit einer System-App öffnen. */
export const canOpenWithSystem = isTauri;

const safe = (name: string) => name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'Datei';

/**
 * Öffnet eine gespeicherte Datei in der Standard-App des Systems – oder, mit `app: 'Preview'`, in der Vorschau-App
 * (macOS). Die Datei liegt dafür als Kopie unter `<Temp>/Mitschrift/<id>/`; Änderungen daran landen nicht in der Notiz.
 */
export async function openWithSystem(blob: Blob, name: string, id: string, app?: string) {
  const [{ tempDir, join }, { mkdir, writeFile }, { openPath }] = await Promise.all([
    import('@tauri-apps/api/path'),
    import('@tauri-apps/plugin-fs'),
    import('@tauri-apps/plugin-opener'),
  ]);
  const dir = await join(await tempDir(), 'Mitschrift', id.slice(0, 8));
  await mkdir(dir, { recursive: true });
  const path = await join(dir, safe(name));
  await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
  await openPath(path, app);
}
