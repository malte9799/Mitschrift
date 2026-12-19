import { useMemo, useSyncExternalStore } from 'react';
import { storage, type FolderDef } from '@/storage';
import { onExternalChange } from '@/storage/changes';
import { allFolders } from '@/app/folders';
import { useNotes } from './useNotes';

/* Gemeinsamer Store wie bei `useNotes`: eine Liste für Seitenleiste, Menüs und Übersicht. */
const listeners = new Set<() => void>();
let registered: FolderDef[] = [];
let off: (() => void) | null = null;

async function load() {
  try {
    registered = await storage.listFolders();
    listeners.forEach((l) => l());
  } catch (err) {
    console.error('Ordner konnten nicht geladen werden', err);
  }
}

/** Signalisiert allen Ansichten, dass sich die Liste der Ordner geändert hat. */
export function notifyFoldersChanged() {
  if (listeners.size) void load();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    off = onExternalChange((c) => c.folders && void load());
    void load();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      off?.();
      off = null;
    }
  };
}

/** Pfade aller Ordner (angelegte und solche mit Notizen), alphabetisch. */
export function useFolders(): string[] {
  const notes = useNotes();
  const list = useSyncExternalStore(subscribe, () => registered);
  return useMemo(() => allFolders(notes ?? [], list.map((f) => f.path)), [notes, list]);
}

/** Aussehen und Beschreibung der angelegten Ordner, nach Pfad. */
export function useFolderDefs(): Map<string, FolderDef> {
  const list = useSyncExternalStore(subscribe, () => registered);
  return useMemo(() => new Map(list.map((f) => [f.path, f])), [list]);
}
