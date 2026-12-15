/**
 * Dateizugriff für den Ordner-Speicher – alles, was `folderAdapter` vom Dateisystem braucht.
 * Pfade sind relativ zum gewählten Ordner und mit `/` getrennt („Anhänge/foto.png“).
 *
 * Umsetzungen: {@link handleFs} (Browser, File System Access API) und `tauriFs` (Desktop-/Mobil-App).
 */
export interface VaultFs {
  /** Name des Ordners, wie er dem Nutzer angezeigt wird. */
  readonly name: string;
  /** Einträge eines Unterordners (`''` = der Ordner selbst); leer, wenn es ihn nicht gibt. */
  list(dir: string): Promise<VaultEntry[]>;
  /** Letzte Änderung (ms) – günstig, ohne den Inhalt zu lesen; `undefined`, wenn es die Datei nicht gibt. */
  modified(path: string): Promise<number | undefined>;
  /** Inhalt und Änderungszeit; `undefined`, wenn es die Datei nicht gibt. */
  read(path: string): Promise<{ blob: Blob; lastModified: number } | undefined>;
  /** Schreibt (fehlende Unterordner werden angelegt) und liefert die neue Änderungszeit. */
  write(path: string, data: string | Blob): Promise<number>;
  /** Löscht die Datei; fehlt sie schon, ist das kein Fehler. */
  remove(path: string): Promise<void>;
  /**
   * Meldet Änderungen von außen (rekursiv). Liefert `null`, wenn die Umgebung das nicht kann –
   * dann gleicht der Ordner-Speicher per Polling ab.
   */
  watch(onChange: () => void): (() => void) | null;
}

export interface VaultEntry {
  name: string;
  kind: 'file' | 'directory';
}

const isNotFound = (err: unknown) => err instanceof DOMException && err.name === 'NotFoundError';

/** Browser: Ordner über ein Directory-Handle der File System Access API (Chrome/Edge am Desktop). */
export function handleFs(root: FileSystemDirectoryHandle): VaultFs {
  async function dirFor(path: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> {
    const parts = path.split('/');
    const name = parts.pop()!;
    let d = root;
    for (const p of parts) d = await d.getDirectoryHandle(p, { create });
    return [d, name];
  }

  async function file(path: string): Promise<File | undefined> {
    try {
      const [d, name] = await dirFor(path, false);
      return await (await d.getFileHandle(name)).getFile();
    } catch (err) {
      if (isNotFound(err) || err instanceof TypeError) return undefined;
      throw err;
    }
  }

  return {
    name: root.name,

    async list(dir) {
      let d = root;
      try {
        if (dir) for (const p of dir.split('/')) d = await d.getDirectoryHandle(p);
      } catch (err) {
        if (isNotFound(err) || err instanceof TypeError) return [];
        throw err;
      }
      const out: VaultEntry[] = [];
      for await (const e of d.values()) out.push({ name: e.name, kind: e.kind });
      return out;
    },

    async modified(path) {
      return (await file(path))?.lastModified;
    },

    async read(path) {
      const f = await file(path);
      return f && { blob: f, lastModified: f.lastModified };
    },

    async write(path, data) {
      const [d, name] = await dirFor(path, true);
      const handle = await d.getFileHandle(name, { create: true });
      const w = await handle.createWritable();
      await w.write(data);
      await w.close();
      return (await handle.getFile()).lastModified;
    },

    async remove(path) {
      try {
        const [d, name] = await dirFor(path, false);
        await d.removeEntry(name);
      } catch (err) {
        if (!isNotFound(err)) throw err;
      }
    },

    watch(onChange) {
      // Chrome ab 129: Benachrichtigung bei Änderungen.
      type Observer = { observe(h: FileSystemHandle, o?: { recursive?: boolean }): Promise<void>; disconnect(): void };
      const Ctor = (globalThis as { FileSystemObserver?: new (cb: () => void) => Observer }).FileSystemObserver;
      if (!Ctor) return null;
      try {
        const o = new Ctor(onChange);
        o.observe(root, { recursive: true }).catch(() => undefined);
        return () => o.disconnect();
      } catch {
        return null;
      }
    },
  };
}
