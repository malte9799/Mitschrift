import type { Note, PropertyDef, PropValue, Tag } from '@/storage';
import { cellText } from '@/blocks/collection/model';
import { norm, noteFeatures, searchText } from './text';

export interface SearchContext {
  tags: Tag[];
  properties: PropertyDef[];
  /** Ordner einer Notiz (bei Unterseiten der ihrer obersten Notiz); ohne Angabe `note.folder`. */
  folderOf?: (note: Note) => string | null;
  /** Für „heute“, „woche“ … – nur in Tests anders. */
  now?: Date;
}

export interface CompiledQuery {
  /** Nichts eingegeben: jede Notiz passt. */
  empty: boolean;
  /** Enthält Operatoren wie `tag:` oder `hat:` (nicht nur Wörter). */
  hasOperators: boolean;
  /** Suchwörter (normalisiert) – für Textausschnitte und Hervorhebung. */
  terms: string[];
  test: (note: Note) => boolean;
}

interface Token {
  negate: boolean;
  key: string | null;
  value: string;
  /** In Anführungszeichen: genau diese Wortfolge. */
  quoted: boolean;
}

/** `-"a b"`, `tag:mathe`, `hat:"offene aufgabe"`, `#mathe`, einfache Wörter. */
function tokenize(raw: string): Token[] {
  const out: Token[] = [];
  const re = /(-?)(?:([\p{L}\p{N}_ä-]+):)?(?:"([^"]*)"|(\S+))/gu;
  for (const m of raw.matchAll(re)) {
    const quoted = m[3] !== undefined;
    let value = (m[3] ?? m[4] ?? '').trim();
    let key = m[2] ? norm(m[2]) : null;
    if (!key && !quoted && /^#[\p{L}\p{N}_/-]+$/u.test(value)) {
      key = 'tag';
      value = value.slice(1);
    }
    if (!value && !key) continue;
    out.push({ negate: m[1] === '-', key, value, quoted });
  }
  return out;
}

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Zeitraum [von, bis) aus „heute“, „woche“, „2026“, „2026-12“, „2026-12-24“. */
function dateRange(spec: string, now: Date): [number, number] | null {
  const s = norm(spec);
  const today = startOfDay(now);
  if (s === 'heute' || s === 'today') return [today, today + DAY];
  if (s === 'gestern' || s === 'yesterday') return [today - DAY, today];
  if (s === 'woche' || s === 'week') return [today - 6 * DAY, today + DAY];
  if (s === 'monat' || s === 'month') return [today - 29 * DAY, today + DAY];
  if (s === 'jahr' || s === 'year') return [today - 364 * DAY, today + DAY];
  let m = /^(\d{4})$/.exec(s);
  if (m) return [new Date(+m[1], 0, 1).getTime(), new Date(+m[1] + 1, 0, 1).getTime()];
  m = /^(\d{4})-(\d{1,2})$/.exec(s);
  if (m) return [new Date(+m[1], +m[2] - 1, 1).getTime(), new Date(+m[1], +m[2], 1).getTime()];
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const from = new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    return [from, from + DAY];
  }
  return null;
}

/** Vergleich mit Zeitpunkt `ts`: `2026`, `>2026-01-01`, `<=heute`, `heute`. */
function dateTest(spec: string, now: Date): ((ts: number) => boolean) | null {
  const m = /^(>=|<=|>|<)?\s*(.+)$/.exec(spec.trim());
  if (!m) return null;
  const range = dateRange(m[2], now);
  if (!range) return null;
  const [from, to] = range;
  switch (m[1]) {
    case '>':
      return (ts) => ts >= to;
    case '>=':
      return (ts) => ts >= from;
    case '<':
      return (ts) => ts < from;
    case '<=':
      return (ts) => ts < to;
    default:
      return (ts) => ts >= from && ts < to;
  }
}

/** Datum „YYYY-MM-DD“ (Eigenschaft) → Zeitpunkt in lokaler Zeit. */
const dayToTs = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN;
};

const FEATURES: Record<string, (f: Set<string>) => boolean> = {
  aufgabe: (f) => f.has('taskItem'),
  aufgaben: (f) => f.has('taskItem'),
  task: (f) => f.has('taskItem'),
  offen: (f) => f.has('openTask'),
  offene: (f) => f.has('openTask'),
  open: (f) => f.has('openTask'),
  bild: (f) => f.has('image') || f.has('gallery'),
  bilder: (f) => f.has('image') || f.has('gallery'),
  image: (f) => f.has('image') || f.has('gallery'),
  link: (f) => f.has('link') || f.has('smartLink'),
  links: (f) => f.has('link') || f.has('smartLink'),
  tabelle: (f) => f.has('table') || f.has('collection'),
  table: (f) => f.has('table') || f.has('collection'),
  code: (f) => f.has('codeBlock') || f.has('code'),
  formel: (f) => f.has('mathBlock') || f.has('mathInline'),
  math: (f) => f.has('mathBlock') || f.has('mathInline'),
  anhang: (f) => f.has('attachment'),
  datei: (f) => f.has('attachment'),
  diagramm: (f) => f.has('mermaid') || f.has('diagram') || f.has('whiteboard'),
  praesentation: (f) => f.has('presentation'),
  folien: (f) => f.has('presentation'),
  karteikarten: (f) => f.has('flashcards'),
  quiz: (f) => f.has('quiz'),
  zuordnen: (f) => f.has('matching'),
  reihenfolge: (f) => f.has('ordering'),
  freitext: (f) => f.has('freetext'),
  luecke: (f) => f.has('cloze'),
  fussnote: (f) => f.has('footnote'),
  kommentar: (f) => f.has('comment'),
  randnotiz: (f) => f.has('comment'),
};

/** Operator-Schlüssel (normalisiert) → Art. */
const KEYS: Record<string, string> = {
  tag: 'tag', tags: 'tag',
  ordner: 'folder', folder: 'folder',
  titel: 'title', title: 'title',
  text: 'body', inhalt: 'body', content: 'body',
  ist: 'is', is: 'is',
  hat: 'has', has: 'has',
  vor: 'before', before: 'before',
  nach: 'after', after: 'after',
  erstellt: 'created', created: 'created',
  geandert: 'updated', geaendert: 'updated', updated: 'updated', modified: 'updated', bearbeitet: 'updated',
};

/** Bedingung eines Tokens; `null`, wenn der Schlüssel unbekannt ist (dann zählt „schlüssel:wert“ als Text). */
function conditionFor(t: Token, ctx: SearchContext, now: Date): ((n: Note) => boolean) | null {
  const value = norm(t.value);
  const kind = t.key ? KEYS[t.key] : undefined;
  const tagNames = (n: Note) => n.tags.map((id) => norm(ctx.tags.find((x) => x.id === id)?.name ?? ''));

  switch (kind) {
    case 'tag':
      return (n) => tagNames(n).some((name) => (t.quoted ? name === value : name.includes(value)));
    case 'folder': {
      const folderOf = ctx.folderOf ?? ((n: Note) => n.folder);
      const path = (n: Note) => norm(folderOf(n) ?? '');
      if (!t.quoted && (value === 'ohne' || value === 'kein' || value === 'none')) return (n) => !folderOf(n);
      // In Anführungszeichen: genau dieser Ordner samt Unterordnern.
      return (n) => (t.quoted ? path(n) === value || path(n).startsWith(`${value}/`) : path(n).includes(value));
    }
    case 'title':
      return (n) => searchText(n).title.includes(value);
    case 'body':
      return (n) => searchText(n).body.includes(value);
    case 'is':
      return (n) => {
        switch (value) {
          case 'favorit': case 'favoriten': case 'stern': case 'starred': case 'favorite':
            return n.starred;
          case 'vorlage': case 'template':
            return !!n.template;
          case 'unterseite': case 'child': case 'sub':
            return !!n.parentId;
          case 'oberste': case 'root': case 'hauptseite':
            return !n.parentId;
          case 'handschrift': case 'stift': case 'ink': case 'handwriting':
            return noteFeatures(n).has('ink');
          case 'prasentation': case 'praesentation': case 'presentation': case 'folien': case 'slides':
            return noteFeatures(n).has('presentation');
          case 'leer': case 'empty':
            return !searchText(n).body.trim();
          default:
            return false;
        }
      };
    case 'has': {
      const test = FEATURES[value];
      if (value === 'eigenschaft' || value === 'property' || value === 'eigenschaften') return (n) => Object.keys(n.props ?? {}).length > 0;
      if (value === 'tag' || value === 'tags') return (n) => n.tags.length > 0;
      if (value === 'unterseiten' || value === 'children') return null;
      return test ? (n) => test(noteFeatures(n)) : () => false;
    }
    case 'before': {
      const r = dateRange(t.value, now);
      return r ? (n) => n.updatedAt < r[0] : () => false;
    }
    case 'after': {
      const r = dateRange(t.value, now);
      return r ? (n) => n.updatedAt >= r[1] : () => false;
    }
    case 'created':
    case 'updated': {
      const test = dateTest(t.value, now);
      return test ? (n) => test(kind === 'created' ? n.createdAt : n.updatedAt) : () => false;
    }
  }

  // Eigenschaft mit diesem Namen?
  if (t.key) {
    const def = ctx.properties.find((p) => norm(p.name.trim()) === t.key);
    if (def) return (n) => propertyMatches(def, n.props?.[def.id], t.value, now);
  }
  return null;
}

function propertyMatches(def: PropertyDef, value: PropValue | undefined, spec: string, now: Date): boolean {
  const empty = value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
  const s = norm(spec);
  if (s === 'leer' || s === 'empty') return empty;
  if (s === 'gesetzt' || s === 'any') return !empty;
  if (empty) return false;
  switch (def.type) {
    case 'number': {
      const m = /^(>=|<=|>|<|=)?\s*(-?\d+(?:[.,]\d+)?)$/.exec(spec.trim());
      if (!m) return false;
      const a = Number(value);
      const b = Number(m[2].replace(',', '.'));
      return m[1] === '>' ? a > b : m[1] === '>=' ? a >= b : m[1] === '<' ? a < b : m[1] === '<=' ? a <= b : a === b;
    }
    case 'date': {
      const test = dateTest(spec, now);
      return test ? test(dayToTs(String(value))) : false;
    }
    case 'checkbox':
      return value === true ? /^(ja|yes|true|wahr|x|1)$/.test(s) : /^(nein|no|false|falsch|0)$/.test(s);
    case 'select':
    case 'multiselect':
      return norm(cellText(def, value)).split(', ').some((label) => label === s) || norm(cellText(def, value)).includes(s);
    default:
      return norm(cellText(def, value)).includes(s);
  }
}

/**
 * Suchsprache: Wörter (alle müssen vorkommen), `"genaue Wortfolge"`, `-ausgeschlossen`, dazu Operatoren:
 * `tag:` / `#tag`, `titel:`, `text:`, `ist:favorit|vorlage|unterseite|leer|präsentation`, `hat:aufgabe|offen|bild|link|tabelle|code|formel|anhang|eigenschaft`,
 * `erstellt:` / `geändert:` (`heute`, `woche`, `2026`, `2026-12`, `>2026-01-01` …), `vor:` / `nach:` sowie
 * jede Eigenschaft unter ihrem Namen (`status:offen`, `punkte:>5`, `fällig:<heute`). Ein vorangestelltes `-` verneint.
 */
export function compileQuery(raw: string, ctx: SearchContext): CompiledQuery {
  const now = ctx.now ?? new Date();
  const tokens = tokenize(raw);
  const checks: ((n: Note) => boolean)[] = [];
  const terms: string[] = [];
  let hasOperators = false;

  for (const t of tokens) {
    let test = t.key ? conditionFor(t, ctx, now) : null;
    if (test) hasOperators = true;
    else {
      // Kein (bekannter) Operator: „uhr:10“ o. Ä. bleibt Suchtext.
      const text = norm(t.key ? `${t.key}:${t.value}` : t.value);
      if (!text) continue;
      if (!t.negate) terms.push(text);
      test = (n) => {
        const s = searchText(n);
        return s.title.includes(text) || s.body.includes(text) || n.tags.some((id) => norm(ctx.tags.find((x) => x.id === id)?.name ?? '').includes(text));
      };
    }
    const base = test;
    checks.push(t.negate ? (n) => !base(n) : base);
  }

  return {
    empty: checks.length === 0,
    hasOperators,
    terms,
    test: (n) => checks.every((c) => c(n)),
  };
}
