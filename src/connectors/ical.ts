/** Kalender-Abos: iCal-Adressen (Google, Apple, itslearning-Export …) in den Mitschrift-Kalender holen. */
import ICAL from 'ical.js';
import type { CalendarEvent } from '@/storage';
import { getEvents, reloadEvents, syncEvents } from '@/app/eventStore';
import { showSource } from '@/app/integrations';
import { netFetch } from './net';
import { getSecret, setSecret } from './secrets';

/** Die Adressen liegen im Schlüsselbund: wer sie kennt, kann den Kalender lesen. */
export async function listFeeds(): Promise<string[]> {
  try {
    return JSON.parse((await getSecret('ical')) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export async function saveFeeds(feeds: string[]) {
  await setSecret('ical', feeds.length ? JSON.stringify(feeds) : '');
  if (feeds.length) showSource('ical');
  await syncFeeds();
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

type Parsed = Omit<CalendarEvent, 'noteId' | 'tags' | 'completed' | 'createdAt' | 'updatedAt' | 'source'>;

/** Termine einer iCal-Datei im Zeitraum, Serien aufgelöst. */
export function parseIcal(data: string, from: Date, to: Date): Parsed[] {
  const root = new ICAL.Component(ICAL.parse(data));
  for (const zone of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(zone);
  const all = root.getAllSubcomponents('vevent').map((c) => new ICAL.Event(c));
  const masters = all.filter((e) => !e.isRecurrenceException());
  for (const e of all) if (e.isRecurrenceException()) masters.find((m) => m.uid === e.uid)?.relateException(e);

  const out: Parsed[] = [];
  const add = (item: ICAL.Event, start: ICAL.Time, end: ICAL.Time | null, occurrence: ICAL.Time) => {
    const startDate = start.isDate ? new Date(start.year, start.month - 1, start.day) : start.toJSDate();
    if (startDate < from || startDate > to || item.component.getFirstPropertyValue('status') === 'CANCELLED') return;
    const endDate = end && !start.isDate ? end.toJSDate() : null;
    out.push({
      id: `ical:${item.uid}:${occurrence.toString()}`.replace(/[^\w:@.-]/g, '_'),
      title: item.summary ?? '',
      date: isoDate(startDate),
      time: start.isDate ? '' : clock(startDate),
      endTime: endDate && isoDate(endDate) === isoDate(startDate) ? clock(endDate) : '',
      notes: [item.location, item.description].filter(Boolean).join('\n'),
    });
  };

  for (const event of masters) {
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate, event.startDate);
      continue;
    }
    const it = event.iterator();
    // Obergrenze gegen endlose Serien, die weit in der Vergangenheit beginnen.
    for (let next = it.next(), i = 0; next && i < 5000; next = it.next(), i++) {
      if (next.toJSDate() > to) break;
      const d = event.getOccurrenceDetails(next);
      add(d.item, d.startDate, d.endDate, next);
    }
  }
  return out;
}

export async function syncFeeds(): Promise<number> {
  const feeds = await listFeeds();
  await reloadEvents();
  // Ohne Abo und ohne Reste davon gibt es nichts zu schreiben.
  if (!feeds.length && !getEvents().some((e) => e.source === 'ical')) return 0;
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth() - 2, 1);
  const to = new Date(now.getFullYear() + 1, now.getMonth(), 1);
  const parsed: Parsed[] = [];
  for (const feed of feeds) {
    const res = await netFetch(feed.replace(/^webcals?:/i, 'https:'));
    if (!res.ok) throw new Error(`Ein Kalender ist nicht erreichbar (${res.status}).`);
    parsed.push(...parseIcal(await res.text(), from, to));
  }
  // Eigene Ergänzungen (verknüpfte Notiz, Tags, erledigt, Klausur) überleben den Abruf.
  const old = new Map(getEvents().map((e) => [e.id, e]));
  const stamp = Date.now();
  const events: CalendarEvent[] = [...new Map(parsed.map((p) => [p.id, p])).values()].map((p) => {
    const prev = old.get(p.id);
    return {
      ...p,
      source: 'ical',
      noteId: prev?.noteId ?? null,
      tags: prev?.tags ?? [],
      completed: prev?.completed ?? false,
      exam: prev?.exam,
      createdAt: prev?.createdAt ?? stamp,
      updatedAt: stamp,
    };
  });
  await syncEvents('ical', events);
  return events.length;
}
