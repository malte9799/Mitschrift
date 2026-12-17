/**
 * Registriert alle Handbuch-Seiten (statischer Inhalt, keine echten Notizen im Speicher).
 * Jede Datei in `src/app/handbuch/pages/*.ts` exportiert eine {@link HandbuchPage}; sie werden
 * automatisch eingesammelt, nach `order` sortiert und über ihren `key` unter `/handbuch/<key>`
 * angezeigt (siehe `HandbuchPage.tsx`, `HandbuchNav.tsx`). Handbuch-Seiten tauchen bewusst nicht
 * in der normalen Notizliste, Sidebar, Suche oder Graph-Ansicht auf – dafür siehe „Als eigene
 * Notiz öffnen“ (`HandbuchPage.tsx`).
 */

import type { CoverName } from './art';
import type { SectionId } from './sections';
import type { SideNote } from '@/editor/sideNotes/model';

/** Live-Vorführung, die oben auf der Seite einen Knopf bekommt (siehe `HandbuchPage.tsx`). */
export type HandbuchDemo = 'learn' | 'present';

/** Randnotiz zum Ansehen: steht neben dem obersten Block, der `anchor` enthält (Position wird beim Laden gesucht). */
export type HandbuchSideNote = Omit<SideNote, 'pos' | 'dy'> & { anchor: string };

export interface PageIds {
  [key: string]: string;
}

export interface HandbuchPage {
  /** Stabiler Schlüssel, z. B. „bloecke“ – zugleich das URL-Segment unter `/handbuch/<key>`. */
  key: string;
  title: string;
  /** null = Hauptseite (`/handbuch`), sonst Schlüssel der Elternseite. */
  parent: string | null;
  /** Reihenfolge in Navigation und „Weiter“-Links (aufsteigend). */
  order: number;
  /** Abschnitt, unter dem das Kapitel in Navigation und auf der Startseite steht (nicht bei der Hauptseite). */
  section?: SectionId;
  /** Ein Satz für die Themenkarte und unter der Überschrift. */
  blurb?: string;
  /** Illustration für Themenkarte und Kopfbild (siehe `art.tsx`). */
  art?: CoverName;
  /** Knopf oben rechts: Lernmodus umschalten bzw. die Seite als Folien präsentieren. */
  demo?: HandbuchDemo;
  /** Echte Randnotizen und Kommentare als Beispiel. */
  sideNotes?: HandbuchSideNote[];
  /** Baut das Tiptap-JSON-Dokument; `ids` bildet jeden Seiten-Schlüssel auf sich selbst ab (für `noteLink`). */
  doc: (ids: PageIds) => object;
}

const modules = import.meta.glob<{ default: HandbuchPage }>('./pages/*.ts', { eager: true });
export const handbuchPages: HandbuchPage[] = Object.values(modules)
  .map((m) => m.default)
  .sort((a, b) => a.order - b.order);

/** Jeder Seiten-Schlüssel bildet auf sich selbst ab – `noteLink(ids.bloecke, …)` verlinkt also auf `/handbuch/bloecke`. */
export const pageIds: PageIds = Object.fromEntries(handbuchPages.map((p) => [p.key, p.key]));

export function getHandbuchPage(key: string): HandbuchPage | undefined {
  return handbuchPages.find((p) => p.key === key);
}

export function childPagesOf(key: string | null): HandbuchPage[] {
  return handbuchPages.filter((p) => p.parent === key);
}

/** Seiten von der Hauptseite bis zur Elternseite von `key` (ohne `key` selbst). */
export function ancestorsOf(key: string): HandbuchPage[] {
  const byKey = new Map(handbuchPages.map((p) => [p.key, p]));
  const chain: HandbuchPage[] = [];
  let cur = byKey.get(key)?.parent ?? null;
  while (cur) {
    const page = byKey.get(cur);
    if (!page) break;
    chain.unshift(page);
    cur = page.parent;
  }
  return chain;
}

/** Alle Seiten in Lesereihenfolge (Tiefensuche): Hauptseite, Kapitel, jeweils mit ihren Unterseiten. */
export function readingOrder(): HandbuchPage[] {
  const out: HandbuchPage[] = [];
  const walk = (parent: string | null) => {
    for (const page of childPagesOf(parent)) {
      out.push(page);
      walk(page.key);
    }
  };
  walk(null);
  return out;
}

/** Vorherige und nächste Seite in Lesereihenfolge. */
export function neighboursOf(key: string): { prev?: HandbuchPage; next?: HandbuchPage } {
  const order = readingOrder();
  const i = order.findIndex((p) => p.key === key);
  if (i < 0) return {};
  return { prev: order[i - 1], next: order[i + 1] };
}
