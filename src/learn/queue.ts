import type { CardReview } from '@/storage';
import type { LearnCard } from './cards';
import { DAY, startOfDay } from './fsrs';

export interface DueSummary {
  /** Fällige Wiederholungen. */
  due: LearnCard[];
  /** Neue Karten, die heute noch dazukommen dürfen. */
  fresh: LearnCard[];
  /** Neue Karten insgesamt (auch über dem Tageslimit). */
  freshTotal: number;
  /** Karten, die schon einen Lernstand haben. */
  learned: number;
  /** Davon „reif“: Stabilität ab 21 Tagen. */
  mature: number;
  /** Fällig in den nächsten 7 Tagen (Index 0 = heute, inkl. bereits Überfälligem). */
  forecast: number[];
}

/** Sortiert die Karten in fällig / neu und zählt für die Statistik. `freshLeft` = noch erlaubte neue Karten heute. */
export function summarize(cards: LearnCard[], reviews: Map<string, CardReview>, now: number, freshLeft: number): DueSummary {
  const due: LearnCard[] = [];
  const fresh: LearnCard[] = [];
  const forecast = Array<number>(7).fill(0);
  let learned = 0;
  let mature = 0;
  const today = startOfDay(now);
  for (const c of cards) {
    const r = reviews.get(c.key);
    if (!r || r.state === 0) {
      fresh.push(c);
      continue;
    }
    learned++;
    if (r.stability >= 21) mature++;
    if (r.due <= now) due.push(c);
    // „Nochmal“-Karten (Minuten) zählen für heute.
    const day = Math.max(0, Math.floor((startOfDay(r.due) - today) / DAY + 0.5));
    if (day < 7) forecast[day]++;
  }
  // Am längsten Überfällige zuerst.
  due.sort((a, b) => (reviews.get(a.key)?.due ?? 0) - (reviews.get(b.key)?.due ?? 0));
  return { due, fresh: fresh.slice(0, Math.max(0, freshLeft)), freshTotal: fresh.length, learned, mature, forecast };
}
