import type { VaultEntry, VaultFs } from './fs';

/**
 * Ordner im Arbeitsspeicher (`VaultFs`) – für Tests des Ordner-Speichers und des Syncs ohne Dateisystem.
 * `files` ist der „Ordner“: Er lässt sich weiterreichen (anderes `VaultFs` auf denselben Dateien = der Ordner wurde verschoben/umbenannt).
 * `edit`/`erase` ändern Dateien wie ein anderes Programm und melden das den Beobachtern (`watch`).
 */
export interface MemoryFolder {
  files: Map<string, { text: Blob; mtime: number }>;
  clock: number;
  watchers: Set<() => void>;
}

export const newMemoryFolder = (): MemoryFolder => ({ files: new Map(), clock: 1_000, watchers: new Set() });

export function memoryFs(folder: MemoryFolder = newMemoryFolder(), name = 'Test'): VaultFs & { folder: MemoryFolder; edit(path: string, text: string): void; erase(path: string): void } {
  const tick = () => ++folder.clock;
  const notify = () => folder.watchers.forEach((w) => w());
  return {
    name,
    folder,
    async list(dir) {
      const prefix = dir ? `${dir}/` : '';
      const seen = new Map<string, VaultEntry>();
      for (const path of folder.files.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf('/');
        if (slash < 0) seen.set(rest, { name: rest, kind: 'file' });
        else seen.set(rest.slice(0, slash), { name: rest.slice(0, slash), kind: 'directory' });
      }
      return [...seen.values()];
    },
    async modified(path) {
      return folder.files.get(path)?.mtime;
    },
    async read(path) {
      const f = folder.files.get(path);
      return f && { blob: f.text, lastModified: f.mtime };
    },
    async write(path, data) {
      const mtime = tick();
      folder.files.set(path, { text: typeof data === 'string' ? new Blob([data]) : data, mtime });
      return mtime;
    },
    async remove(path) {
      folder.files.delete(path);
    },
    watch(onChange) {
      folder.watchers.add(onChange);
      return () => folder.watchers.delete(onChange);
    },
    edit(path, text) {
      folder.files.set(path, { text: new Blob([text]), mtime: tick() });
      notify();
    },
    erase(path) {
      folder.files.delete(path);
      notify();
    },
  };
}
