import type { CardReview } from '@/storage';

/**
 * FSRS-5 (Free Spaced Repetition Scheduler): schätzt für jede Karte, wie gut sie noch sitzt, und setzt die nächste
 * Wiederholung dorthin, wo man sie mit der gewünschten Wahrscheinlichkeit (Standard 90 %) noch weiß.
 * Die Gewichte sind die Standardwerte des Verfahrens.
 */
const W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const DECAY = -0.5;
const FACTOR = 19 / 81;
const MAX_DAYS = 36500;

export const DAY = 86_400_000;
export type Grade = 1 | 2 | 3 | 4;
export const GRADES: { grade: Grade; label: string }[] = [
  { grade: 1, label: 'Nochmal' },
  { grade: 2, label: 'Schwer' },
  { grade: 3, label: 'Gut' },
  { grade: 4, label: 'Leicht' },
];

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const d0 = (g: number) => clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10);

/** Wahrscheinlichkeit, die Karte nach `days` Tagen noch zu wissen. */
export const retrievability = (days: number, stability: number) => Math.pow(1 + (FACTOR * days) / stability, DECAY);

/** Abstand in Tagen, nach dem die Abrufwahrscheinlichkeit auf `retention` fällt. */
export const intervalFor = (stability: number, retention: number) =>
  clamp(Math.round((stability / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1)), 1, MAX_DAYS);

export const startOfDay = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
/** Beginn des Tages in `days` Tagen (Sommerzeit-fest). */
const dayStart = (now: number, days: number) => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};

export const emptyReview = (id: string, noteId: string): CardReview => ({ id, noteId, state: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last: 0 });

/** Neuer Lernstand nach einer Antwort. Wiederholte Fehler („Nochmal“) kommen nach 10 Minuten wieder, alles andere tageweise. */
export function schedule(prev: CardReview, grade: Grade, now: number, retention = 0.9, maxDays?: number): CardReview {
  let { stability, difficulty, lapses } = prev;
  let state: CardReview['state'];
  let due: number;

  if (prev.state === 0 || stability <= 0) {
    stability = Math.max(0.1, W[grade - 1]);
    difficulty = d0(grade);
  } else {
    const days = Math.max(0, (now - prev.last) / DAY);
    const r = retrievability(days, stability);
    // Schwierigkeit: wandert mit der Antwort, zieht sich zum Mittelwert zurück.
    const raw = difficulty - W[6] * (grade - 3);
    difficulty = clamp(W[7] * d0(4) + (1 - W[7]) * raw, 1, 10);
    if (grade === 1) {
      stability = Math.min(stability, Math.max(0.1, W[11] * Math.pow(difficulty, -W[12]) * (Math.pow(stability + 1, W[13]) - 1) * Math.exp((1 - r) * W[14])));
      lapses++;
    } else {
      const hard = grade === 2 ? W[15] : 1;
      const easy = grade === 4 ? W[16] : 1;
      stability *= 1 + Math.exp(W[8]) * (11 - difficulty) * Math.pow(stability, -W[9]) * (Math.exp((1 - r) * W[10]) - 1) * hard * easy;
    }
  }

  if (grade === 1) {
    state = prev.state === 0 ? 1 : 3;
    due = now + 10 * 60_000;
  } else {
    state = 2;
    due = dayStart(now, Math.min(intervalFor(stability, retention), maxDays ?? MAX_DAYS));
  }
  return { ...prev, state, due, stability, difficulty, lapses, reps: prev.reps + 1, last: now };
}

/** Kurzform wie „10 Min“, „3 T“, „2 Mon“ für den Abstand bis zur nächsten Wiederholung. */
export function fmtSpan(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${Math.max(1, min)} Min`;
  const days = Math.round(ms / DAY);
  if (days < 1) return `${Math.round(ms / 3_600_000)} Std`;
  if (days < 30) return `${days} T`;
  if (days < 365) return `${Math.round(days / 30)} Mon`;
  return `${(days / 365).toFixed(1).replace('.', ',')} J`;
}

/** Nächster Abstand je Antwort – für die Beschriftung der Knöpfe. */
export function previewSpans(prev: CardReview, now: number, retention = 0.9, maxDays?: number): Record<Grade, string> {
  const out = {} as Record<Grade, string>;
  for (const { grade } of GRADES) {
    const due = schedule(prev, grade, now, retention, maxDays).due;
    // Tageweise Termine zählen ab Tagesbeginn („1 T“ = morgen), nur „Nochmal“ in Minuten.
    out[grade] = grade === 1 ? fmtSpan(due - now) : fmtSpan(Math.round((due - startOfDay(now)) / DAY) * DAY);
  }
  return out;
}
