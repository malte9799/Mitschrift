import type { CalendarEvent, Note } from '@/storage';
import type { LearnCard } from './cards';
import { DAY, startOfDay } from './fsrs';

export interface Exam {
  event: CalendarEvent;
  /** Tage bis zum Termin (0 = heute). */
  daysLeft: number;
  /** Karten, die für diese Klausur gelten. */
  cards: LearnCard[];
}

/** Karten einer Klausur: die verknüpfte Notiz samt Unterseiten und alle Notizen mit einem der Tags; ohne beides alle Karten. */
function inScope(e: CalendarEvent, card: LearnCard, notes: Map<string, Note>): boolean {
  if (!e.noteId && e.tags.length === 0) return true;
  if (e.tags.some((t) => card.tags.includes(t))) return true;
  // Verknüpfte Notiz oder eine ihrer Unterseiten.
  for (let id: string | null | undefined = card.noteId, hops = 0; id && hops < 50; hops++) {
    if (id === e.noteId) return true;
    id = notes.get(id)?.parentId;
  }
  return false;
}

/** Kommende Klausuren (ab heute), nächste zuerst, mit ihren Karten. */
export function upcomingExams(events: CalendarEvent[], cards: LearnCard[], notes: Note[], now: number): Exam[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const today = startOfDay(now);
  return events
    .filter((e) => e.exam && !e.completed)
    .map((event) => {
      const [y, m, d] = event.date.split('-').map(Number);
      const day = new Date(y, (m || 1) - 1, d || 1).getTime();
      return { event, daysLeft: Math.round((day - today) / DAY), cards: [] as LearnCard[] };
    })
    .filter((x) => x.daysLeft >= 0)
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .map((x) => ({ ...x, cards: cards.filter((c) => inScope(x.event, c, byId)) }));
}

/**
 * Längster erlaubter Abstand (in Tagen) für eine Karte, damit sie vor der Klausur noch ein paar Mal drankommt:
 * jede Wiederholung höchstens halb so weit weg wie die Klausur, die letzte spätestens am Vortag. Ohne Klausur: kein Limit.
 */
export function examCap(card: LearnCard, exams: Exam[]): number | undefined {
  let cap: number | undefined;
  for (const x of exams) {
    if (x.daysLeft <= 1 || !x.cards.some((c) => c.key === card.key)) continue;
    const limit = Math.max(1, Math.min(x.daysLeft - 1, Math.floor(x.daysLeft / 2)));
    cap = cap === undefined ? limit : Math.min(cap, limit);
  }
  return cap;
}

/** Neue Karten, die heute mindestens dazukommen müssen, damit alle ~3 Tage vor der Klausur angelernt sind. */
export function newNeededToday(exams: Exam[], isFresh: (c: LearnCard) => boolean): number {
  const fresh = new Set<string>();
  let need = 0;
  for (const x of exams) {
    const open = x.cards.filter((c) => isFresh(c) && !fresh.has(c.key));
    open.forEach((c) => fresh.add(c.key));
    if (open.length) need += Math.ceil(open.length / Math.max(1, x.daysLeft - 3));
  }
  return need;
}
