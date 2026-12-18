import { useSyncExternalStore } from 'react';
import type { CalendarSource } from '@/storage';
import { isTauri } from '@/platform';

/** Integrationsquellen für den Kalender, je mit Anzeigename und ob sie schon nutzbar ist. */
export interface IntegrationMeta {
  source: Exclude<CalendarSource, 'manual'>;
  label: string;
  /** Kurzbeschreibung, z. B. in der Einrichtungs-Karte. */
  hint: string;
  /** Noch keine echte Anbindung (z. B. itslearning ohne API-Zugang) – zeigt nur einen Hinweis. */
  comingSoon?: boolean;
}

export const INTEGRATIONS: IntegrationMeta[] = [
  ...(isTauri ? [{ source: 'ical' as const, label: 'Abos', hint: 'Einrichten unter „Verbinden“ in der Seitenleiste.' }] : []),
  { source: 'itslearning', label: 'itslearning', hint: 'Folgt später.', comingSoon: true },
];

const VISIBLE_KEY = 'mitschrift-calendar-sources';

function loadVisible(): Set<CalendarSource> {
  try {
    const stored = JSON.parse(localStorage.getItem(VISIBLE_KEY) ?? 'null') as string[] | null;
    if (stored) return new Set(['manual', ...stored] as CalendarSource[]);
  } catch {
    /* ignorieren */
  }
  return new Set(['manual', 'itslearning', 'ical']);
}

let visible = loadVisible();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function persist() {
  try {
    localStorage.setItem(VISIBLE_KEY, JSON.stringify([...visible].filter((s) => s !== 'manual')));
  } catch {
    /* ignorieren */
  }
}

export function isSourceVisible(source: CalendarSource) {
  return visible.has(source);
}

/** Blendet eine Quelle ein, z. B. nachdem sie neu eingerichtet wurde. */
export function showSource(source: CalendarSource) {
  if (!visible.has(source)) toggleSource(source);
}

export function toggleSource(source: CalendarSource) {
  const next = new Set(visible);
  if (next.has(source)) next.delete(source);
  else next.add(source);
  visible = next;
  persist();
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Welche Kalenderquellen aktuell eingeblendet sind (immer inkl. `manual`). */
export function useVisibleSources(): Set<CalendarSource> {
  return useSyncExternalStore(subscribe, () => visible);
}
