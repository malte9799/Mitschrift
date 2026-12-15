import { useEffect, useState } from 'react';
import { storage, type CardReview } from '@/storage';
import { onExternalChange } from '@/storage/changes';
import { DAY, startOfDay } from './fsrs';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Lernstände aller Karten, nach Schlüssel; aktualisiert sich bei jeder Antwort (auch von außen im Ordner). */
export function useReviews(): Map<string, CardReview> | null {
  const [map, setMap] = useState<Map<string, CardReview> | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => storage.listReviews().then((l) => alive && setMap(new Map(l.map((r) => [r.id, r]))));
    void load();
    listeners.add(load);
    const off = onExternalChange((c) => c.reviews && void load());
    return () => {
      alive = false;
      listeners.delete(load);
      off();
    };
  }, []);
  return map;
}

export async function saveReview(r: CardReview) {
  await storage.saveReviews([r]);
  noteStudyDay(r);
  notify();
}

export async function resetReviews(ids: string[]) {
  await storage.saveReviews([], ids);
  notify();
}

// ---- Einstellungen und Serie (pro Gerät) ----
const PREFS = 'mitschrift.learn';
export interface LearnPrefs {
  /** Gewünschte Behaltensquote. */
  retention: number;
  /** Neue Karten pro Tag. */
  newPerDay: number;
}
export function loadLearnPrefs(): LearnPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Partial<LearnPrefs>;
    return { retention: v.retention && v.retention >= 0.7 && v.retention <= 0.97 ? v.retention : 0.9, newPerDay: Number.isFinite(v.newPerDay) ? Math.max(0, v.newPerDay as number) : 20 };
  } catch {
    return { retention: 0.9, newPerDay: 20 };
  }
}
export function saveLearnPrefs(p: LearnPrefs) {
  localStorage.setItem(PREFS, JSON.stringify(p));
}

const DAYS_KEY = 'mitschrift.learn.days';
const dayKey = (ms: number) => new Date(ms).toLocaleDateString('sv-SE');
/** Tage mit Wiederholungen → Anzahl neu gelernter Karten an diesem Tag. */
function readDays(): Record<string, { n: number; fresh: number }> {
  try {
    return JSON.parse(localStorage.getItem(DAYS_KEY) ?? '{}');
  } catch {
    return {};
  }
}
function noteStudyDay(r: CardReview) {
  const days = readDays();
  const k = dayKey(r.last);
  const e = days[k] ?? { n: 0, fresh: 0 };
  e.n++;
  if (r.reps === 1) e.fresh++;
  days[k] = e;
  // Nur die letzten 400 Tage behalten.
  const keys = Object.keys(days).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - 400))) delete days[old];
  localStorage.setItem(DAYS_KEY, JSON.stringify(days));
}

export interface StudyStats {
  today: number;
  freshToday: number;
  streak: number;
}
export function studyStats(now = Date.now()): StudyStats {
  const days = readDays();
  const today = days[dayKey(now)];
  // Serie: aufeinanderfolgende Tage bis heute (ein noch unbegonnener heutiger Tag bricht sie nicht).
  let streak = 0;
  let t = startOfDay(now);
  if (!days[dayKey(t)]) t -= DAY;
  while (days[dayKey(t)]) {
    streak++;
    t = new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate() - 1).getTime();
  }
  return { today: today?.n ?? 0, freshToday: today?.fresh ?? 0, streak };
}
