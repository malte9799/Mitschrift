import { useEffect, useState } from 'react';

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
}

const KEY = 'mitschrift.savedSearches';
const listeners = new Set<() => void>();

function read(): SavedSearch[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.query === 'string') : [];
  } catch {
    return [];
  }
}

function write(list: SavedSearch[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  for (const l of listeners) l();
}

export function addSavedSearch(name: string, query: string): SavedSearch {
  const s = { id: crypto.randomUUID().slice(0, 8), name: name.trim() || query.trim(), query: query.trim() };
  write([...read(), s]);
  return s;
}

export function removeSavedSearch(id: string) {
  write(read().filter((s) => s.id !== id));
}

export function renameSavedSearch(id: string, name: string) {
  write(read().map((s) => (s.id === id ? { ...s, name: name.trim() || s.name } : s)));
}

/** Gespeicherte Suchen; bleibt zwischen Tabs und Fenstern synchron. */
export function useSavedSearches(): SavedSearch[] {
  const [list, setList] = useState(read);
  useEffect(() => {
    const update = () => setList(read());
    listeners.add(update);
    const onStorage = (e: StorageEvent) => e.key === KEY && update();
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(update);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return list;
}
