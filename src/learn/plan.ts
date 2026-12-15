import type { CalendarEvent, CardReview, Note } from '@/storage';
import { allCards, type LearnCard } from './cards';
import { newNeededToday, upcomingExams, type Exam } from './exams';
import { summarize, type DueSummary } from './queue';
import type { LearnPrefs, StudyStats } from './store';

export interface Plan {
  cards: LearnCard[];
  exams: Exam[];
  summary: DueSummary;
  /** Heute erlaubte neue Karten (Tageslimit, bei Klausuren ggf. höher). */
  freshLeft: number;
}

/** Fällige und neue Karten für `notes` – mit Klausur-Anhebung des Tageslimits (nötige neue Karten pro Tag bis kurz vor dem Termin). */
export function planFor(notes: Note[], scope: Note[], reviews: Map<string, CardReview>, events: CalendarEvent[], prefs: LearnPrefs, stats: StudyStats, now: number): Plan {
  const everything = allCards(notes);
  const exams = upcomingExams(events, everything, notes, now);
  const isFresh = (c: LearnCard) => (reviews.get(c.key)?.state ?? 0) === 0;
  const needed = newNeededToday(exams, isFresh);
  // Heute schon neu Gelernte zählen zum Soll dazu, sonst schrumpft es im Laufe des Tages.
  const freshLeft = Math.max(Math.max(0, prefs.newPerDay - stats.freshToday), needed);
  const cards = scope === notes ? everything : allCards(scope);
  return { cards, exams, summary: summarize(cards, reviews, now, freshLeft), freshLeft };
}
