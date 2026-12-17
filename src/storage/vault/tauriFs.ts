import { open } from '@tauri-apps/plugin-dialog';
import { exists, mkdir, readDir, readFile, remove, rename, stat, watch, writeFile } from '@tauri-apps/plugin-fs';
import type { VaultEntry, VaultFs } from './fs';

/**
 * App (Tauri): Ordner über das Dateisystem des Rechners. Wird nur in der App geladen (dynamischer Import),
 * die Web-Version braucht diese Module nicht.
 */
export function tauriFs(root: string): VaultFs {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  const abs = (path: string) => (path ? `${base}${sep}${path.split('/').join(sep)}` : base);
  const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');

  async function modified(path: string) {
    const p = abs(path);
    try {
      return (await stat(p)).mtime?.getTime() ?? 0;
    } catch (err) {
      // Der Normalfall (Datei da) braucht nur einen Aufruf; erst beim Fehler fragen, ob sie schlicht fehlt.
      if (!(await exists(p))) return undefined;
      throw err;
    }
  }

  return {
    name: base.split(/[\\/]/).pop() || base,

    async list(dir) {
      const p = abs(dir);
      if (!(await exists(p))) return [];
      const entries = await readDir(p);
      return entries
        .filter((e) => e.isFile || e.isDirectory)
        .map((e): VaultEntry => ({ name: e.name, kind: e.isDirectory ? 'directory' : 'file' }));
    },

    modified,

    async read(path) {
      const p = abs(path);
      try {
        const [bytes, info] = await Promise.all([readFile(p), stat(p)]);
        return { blob: new Blob([bytes]), lastModified: info.mtime?.getTime() ?? 0 };
      } catch (err) {
        if (!(await exists(p))) return undefined;
        throw err;
      }
    },

    async write(path, data) {
      const parent = parentOf(path);
      if (parent) await mkdir(abs(parent), { recursive: true });
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
      // Erst daneben schreiben, dann umbenennen: Bricht das Schreiben ab, bleibt die alte Datei heil.
      const name = path.split('/').pop()!;
      const tmp = abs(parent ? `${parent}/.${name}.tmp` : `.${name}.tmp`);
      await writeFile(tmp, bytes);
      await rename(tmp, abs(path));
      return (await modified(path)) ?? Date.now();
    },

    async remove(path) {
      const p = abs(path);
      if (await exists(p)) await remove(p);
    },

    watch(onChange) {
      let stop: (() => void) | null = null;
      let cancelled = false;
      void watch(base, () => onChange(), { recursive: true, delayMs: 300 })
        .then((unwatch) => {
          if (cancelled) unwatch();
          else stop = unwatch;
        })
        .catch((err) => console.warn('Mitschrift: Ordner kann nicht beobachtet werden', err));
      return () => {
        cancelled = true;
        stop?.();
      };
    },
  };
}

/** Fehler der Rechte-Prüfung von Tauri: Der Pfad ist für diese App (noch) nicht freigegeben. */
export function isScopeError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return /forbidden path|not allowed on the scope/i.test(msg);
}

/** Darf die App den Ordner lesen? Wirft nur bei anderen Fehlern als fehlender Freigabe. */
export async function tauriFolderAllowed(path: string) {
  try {
    await exists(path);
    return true;
  } catch (err) {
    if (isScopeError(err)) return false;
    throw err;
  }
}

/**
 * Ordner erneut freigeben: Freigaben merkt sich jede App für sich (die Beta also nicht die der installierten App).
 * Der Dialog öffnet direkt im Ordner; „Öffnen“ gibt ihn frei. Liefert den gewählten Pfad oder `null`.
 */
export async function regrantTauriFolder(path: string): Promise<string | null> {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path;
  const picked = await open({ directory: true, multiple: false, recursive: true, defaultPath: path, title: `„${name}“ für Mitschrift freigeben` });
  return typeof picked === 'string' ? picked : null;
}

/** Ordner über den Dialog des Systems wählen; `null` = abgebrochen. */
export async function pickTauriFolder(title = 'Ordner für Mitschrift wählen'): Promise<string | null> {
  const picked = await open({ directory: true, multiple: false, recursive: true, title });
  return typeof picked === 'string' ? picked : null;
}

/**
 * Neuen Vault-Ordner `parent/name` anlegen. Das übernimmt die Rust-Seite (create_vault_dir): Sie gibt genau
 * diesen neuen Ordner frei – der Elternordner (z. B. „Dokumente“) muss dafür nicht freigegeben sein.
 * Ein leerer Ordner gleichen Namens wird übernommen, ein gefüllter nicht (wie in Obsidian).
 */
export async function createTauriFolder(parent: string, name: string): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('create_vault_dir', { parent, name });
}
