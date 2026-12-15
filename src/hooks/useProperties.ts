import { useEffect, useState } from 'react';
import { storage, type PropertyDef } from '@/storage';
import { onExternalChange } from '@/storage/changes';

const listeners = new Set<() => void>();

/** Signalisiert allen Listen, dass sich die Eigenschafts-Definitionen geändert haben. */
export function notifyPropertiesChanged() {
  for (const l of listeners) l();
}

/** Definitionen aller Eigenschaften; aktualisiert sich bei jeder Änderung (auch von außen im Ordner). */
export function useProperties() {
  const [list, setList] = useState<PropertyDef[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => storage.listProperties().then((l) => alive && setList(l));
    void load();
    listeners.add(load);
    const off = onExternalChange((c) => c.properties && void load());
    return () => {
      alive = false;
      listeners.delete(load);
      off();
    };
  }, []);
  return list;
}

/** Speichert die Definitionen und meldet es allen Ansichten. */
export async function saveProperties(list: PropertyDef[]) {
  await storage.saveProperties(list);
  notifyPropertiesChanged();
}
