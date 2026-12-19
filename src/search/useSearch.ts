import { useMemo } from 'react';
import { folderOf } from '@/app/folders';
import { useNotes } from '@/hooks/useNotes';
import { useProperties } from '@/hooks/useProperties';
import { useTags } from '@/hooks/useTags';
import { compileQuery, type CompiledQuery } from './query';

/** Übersetzt den Suchtext einmal pro Eingabe in eine Prüffunktion (mit aktuellen Tags, Eigenschaften und Ordnern). */
export function useSearch(query: string): CompiledQuery {
  const tags = useTags();
  const properties = useProperties();
  const notes = useNotes();
  return useMemo(
    () => compileQuery(query, { tags: tags ?? [], properties: properties ?? [], folderOf: (n) => folderOf(n, notes ?? []) }),
    [query, tags, properties, notes],
  );
}
