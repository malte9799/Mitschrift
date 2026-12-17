/**
 * Browser-Umgebung für Tests in Node: `localStorage` im Arbeitsspeicher, `window` als EventTarget (Änderungs-Events),
 * ein minimales `document` (der Ordner-Speicher fragt Sichtbarkeit und Fokus ab).
 */
export class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  [name: string]: unknown;
}

export function installBrowserEnv() {
  const g = globalThis as Record<string, unknown>;
  const ls = new MemoryStorage();
  g.localStorage = ls;
  g.window ??= new EventTarget();
  return ls;
}

/** Minimales `document` für `FolderAdapter.watch()` (fragt Sichtbarkeit ab). Nicht global: Editor-Module vertragen ein falsches `document` nicht. */
export function installFolderWatchEnv() {
  const g = globalThis as Record<string, unknown>;
  g.document ??= Object.assign(new EventTarget(), { visibilityState: 'visible' });
}
