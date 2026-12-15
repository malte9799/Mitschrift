import { useMemo } from 'react';
import { useProperties } from '@/hooks/useProperties';
import { useTags } from '@/hooks/useTags';
import { compileQuery, type CompiledQuery } from './query';

/** Übersetzt den Suchtext einmal pro Eingabe in eine Prüffunktion (mit aktuellen Tags und Eigenschaften). */
export function useSearch(query: string): CompiledQuery {
  const tags = useTags();
  const properties = useProperties();
  return useMemo(() => compileQuery(query, { tags: tags ?? [], properties: properties ?? [] }), [query, tags, properties]);
}
