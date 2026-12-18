/**
 * MCP-Werkzeuge für Präsentationen: Agenten legen Folien an, lesen sie strukturiert und ändern sie gezielt.
 * Die Folien entstehen aus den Layouts des Folien-Editors (Platzhalter nach Rolle gefüllt).
 */
import { storage, type Note, type Tag } from '@/storage';
import { notifyNotesChanged } from '@/hooks/useNotes';
import { getActiveNote } from '@/app/activeNote';
import {
  LAYOUTS,
  SHAPES,
  THEMES,
  TRANSITIONS,
  createImageElement,
  createShapeElement,
  createSlide,
  defaultTextStyle,
  deckFromContent,
  deckToJSON,
  duplicateSlide,
  isPresentationContent,
  layoutOf,
  newDeck,
  richText,
  richFromText,
  slideTitle,
  type Aspect,
  type Deck,
  type ImageElement,
  type LayoutId,
  type RichDoc,
  type ShapeKind,
  type Slide,
  type SlideElement,
  type TextElement,
  type ThemeId,
  type TransitionType,
} from '@/blocks/presentation/model';
import type { Args, Tool } from './mcp';

/** Was die Werkzeuge aus mcp.ts brauchen (vermeidet einen Importkreis). */
export interface PresentationHelpers {
  text: (args: Args, key: string) => string;
  findNote: (id: string) => Promise<Note>;
  tagIds: (args: Args) => Promise<{ ids: string[]; all: Tag[] }>;
  /** Parent prüfen (null = keiner). */
  parentOf: (args: Args) => Promise<string | null>;
  /** Neue Notiz anlegen und – bei ausgewählten Dokumenten – für den Agenten freigeben. */
  create: (init: { title: string; content: string; tags: string[]; parentId: string | null }) => Promise<Note>;
  summary: (note: Note, tags: Tag[]) => unknown;
}

const str = { type: 'string' };
const LAYOUT_IDS = LAYOUTS.map((l) => l.id);
const THEME_IDS = THEMES.map((t) => t.id);
const TRANSITION_IDS = TRANSITIONS.map((t) => t.id);
const SHAPE_IDS = SHAPES.map((s) => s.id);
const THEME_COLORS = ['bg', 'text', 'soft', 'accent', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'];

/** Felder einer Folie je Layout, in der Reihenfolge der Platzhalter. */
const SLOTS: Record<LayoutId, string[]> = {
  title: ['title', 'subtitle'],
  titleContent: ['title', 'body'],
  section: ['title', 'subtitle'],
  twoColumns: ['title', 'left', 'right'],
  titleOnly: ['title'],
  imageText: ['title', 'body'],
  quote: ['quote', 'author'],
  statement: ['title'],
  blank: [],
};
const TEXT_FIELDS = ['title', 'subtitle', 'body', 'left', 'right', 'quote', 'author'] as const;

const SLIDE_PROPS = {
  layout: { type: 'string', enum: LAYOUT_IDS, description: 'Standard: erste Folie „title“, alle anderen „titleContent“.' },
  title: { ...str, description: 'Titel (Layouts title, titleContent, section, twoColumns, titleOnly, imageText, statement).' },
  subtitle: { ...str, description: 'Untertitel (Layouts title, section).' },
  body: { ...str, description: 'Inhalt (titleContent, imageText). Zeilen mit „- “ oder „* “ werden Aufzählung, „1. “ nummeriert; **fett**, *kursiv* möglich.' },
  left: { ...str, description: 'Linke Spalte (twoColumns), Markdown wie body.' },
  right: { ...str, description: 'Rechte Spalte (twoColumns), Markdown wie body.' },
  quote: { ...str, description: 'Zitat (Layout quote).' },
  author: { ...str, description: 'Urheber des Zitats (Layout quote).' },
  notes: { ...str, description: 'Referentennotizen (Sprechertext), reiner Text.' },
  transition: { type: 'string', enum: TRANSITION_IDS, description: 'Übergang zu dieser Folie.' },
  image_url: { ...str, description: 'https-URL eines Bildes (Layout imageText: im Bildfeld, sonst mittig auf der Folie).' },
  shapes: {
    type: 'array',
    description: 'Zusätzliche Formen. Koordinaten in Einheiten der Folie: 1920×1080 (bei 4:3: 1440×1080).',
    items: {
      type: 'object',
      properties: {
        shape: { type: 'string', enum: SHAPE_IDS },
        x: { type: 'number' },
        y: { type: 'number' },
        w: { type: 'number' },
        h: { type: 'number' },
        color: { ...str, description: `Füllfarbe: #RRGGBB oder Themenfarbe (${THEME_COLORS.join(', ')}).` },
        text: str,
      },
      required: ['shape', 'x', 'y', 'w', 'h'],
    },
  },
};

type Spec = Record<string, unknown>;
const isObj = (v: unknown): v is Spec => !!v && typeof v === 'object' && !Array.isArray(v);
const optStr = (s: Spec, key: string): string | undefined => {
  const v = s[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new Error(`„${key}“ muss Text sein.`);
  return v;
};
const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => {
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) throw new Error(`${what} „${String(v)}“ ist ungültig. Erlaubt: ${list.join(', ')}.`);
  return v as T;
};

/* ------------------------------------------------------------ Markdown → Rich-Text */

function inline(s: string): unknown[] {
  const out: unknown[] = [];
  for (const part of s.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) out.push({ type: 'text', text: part.slice(2, -2), marks: [{ type: 'bold' }] });
    else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) out.push({ type: 'text', text: part.slice(1, -1), marks: [{ type: 'italic' }] });
    else out.push({ type: 'text', text: part });
  }
  return out;
}

/** Markdown-artiger Text → Rich-Text. `bullets`: einfache Zeilen werden Aufzählungspunkte (Inhaltsfelder). */
export function markdownToRich(md: string, bullets: boolean): RichDoc {
  const blocks: unknown[] = [];
  let list: { kind: 'bulletList' | 'orderedList'; items: unknown[] } | null = null;
  const flush = () => {
    if (list) blocks.push({ type: list.kind, content: list.items });
    list = null;
  };
  const item = (kind: 'bulletList' | 'orderedList', s: string) => {
    if (list?.kind !== kind) {
      flush();
      list = { kind, items: [] };
    }
    list.items.push({ type: 'listItem', content: [{ type: 'paragraph', content: inline(s) }] });
  };
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const b = /^\s*[-*•]\s+(.*)$/.exec(line);
    const o = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (b) item('bulletList', b[1]);
    else if (o) item('orderedList', o[1]);
    else if (bullets) item('bulletList', line.trim());
    else {
      flush();
      blocks.push({ type: 'paragraph', content: inline(line.trim()) });
    }
  }
  flush();
  return { type: 'doc', content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

/* ------------------------------------------------------------------ Folien bauen */

function colorRef(c: unknown): string | undefined {
  if (c === undefined || c === null || c === '') return undefined;
  if (typeof c !== 'string') throw new Error('„color“ muss Text sein.');
  const v = c.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return v;
  const name = v.replace(/^theme:/, '');
  if (THEME_COLORS.includes(name)) return `theme:${name}`;
  throw new Error(`Farbe „${c}“ ist ungültig. Erlaubt: #RRGGBB oder ${THEME_COLORS.join(', ')}.`);
}

function httpsUrl(v: string): string {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`image_url „${v}“ ist keine gültige URL.`);
  }
  if (u.protocol !== 'https:') throw new Error('image_url muss mit https:// beginnen.');
  return u.toString();
}

const num = (v: unknown, what: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`„${what}“ muss eine Zahl sein.`);
  return Math.round(Math.min(max, Math.max(min, v)));
};

/** Schreibt Textfelder in die Platzhalter der Folie. Felder ohne Platz im Layout sind ein Fehler. */
function applyFields(slide: Slide, spec: Spec) {
  const layout = slide.data.layout;
  const slots = SLOTS[layout];
  const def = layoutOf(layout);
  for (const field of TEXT_FIELDS) {
    const val = optStr(spec, field);
    if (val === undefined) continue;
    const idx = slots.indexOf(field);
    if (idx < 0) throw new Error(`Das Layout „${layout}“ hat kein Feld „${field}“ (verfügbar: ${slots.join(', ') || 'keine'}).`);
    const role = def.placeholders[idx].role;
    const nth = def.placeholders.slice(0, idx).filter((p) => p.role === role).length;
    const els = slide.data.elements.filter((e): e is TextElement => e.type === 'text' && e.role === role);
    const el = els[nth];
    if (!el) throw new Error(`Das Feld „${field}“ wurde auf dieser Folie gelöscht.`);
    el.doc = markdownToRich(val, !!def.placeholders[idx].bullets);
  }
}

function addImage(slide: Slide, aspect: Aspect, url: string, alt?: string) {
  const src = httpsUrl(url);
  const holder = slide.data.elements.find((e): e is ImageElement => e.type === 'image' && !e.src);
  if (holder) {
    holder.src = src;
    if (alt) holder.alt = alt;
  } else {
    const img = createImageElement(src, { w: 1280, h: 720 }, aspect);
    if (alt) img.alt = alt;
    slide.data.elements.push(img);
  }
}

function addShapes(slide: Slide, aspect: Aspect, shapes: unknown) {
  if (shapes === undefined) return;
  if (!Array.isArray(shapes)) throw new Error('„shapes“ muss eine Liste sein.');
  for (const s of shapes) {
    if (!isObj(s)) throw new Error('Jede Form in „shapes“ muss ein Objekt sein.');
    const kind = oneOf(s.shape, SHAPE_IDS as ShapeKind[], 'Form');
    const el = createShapeElement(kind, aspect);
    el.x = num(s.x, 'x', -2000, 4000);
    el.y = num(s.y, 'y', -2000, 4000);
    el.w = num(s.w, 'w', 0, 4000);
    el.h = num(s.h, 'h', 0, 4000);
    const color = colorRef(s.color);
    if (color) {
      if (kind === 'line') el.stroke = { ...el.stroke, color };
      else el.fill = color;
    }
    const t = optStr(s, 'text');
    if (t) {
      el.doc = richFromText(t);
      el.style = defaultTextStyle('free', { size: 36, align: 'center', valign: 'middle', color: color && kind !== 'line' ? 'theme:bg' : 'theme:text', autoFit: true });
    }
    slide.data.elements.push(el);
  }
}

function applyCommon(slide: Slide, aspect: Aspect, spec: Spec) {
  const notes = optStr(spec, 'notes');
  if (notes !== undefined) slide.data.notes = notes;
  if (spec.transition !== undefined) slide.data.transition.type = oneOf(spec.transition, TRANSITION_IDS as TransitionType[], 'Übergang');
  const img = optStr(spec, 'image_url');
  if (img) addImage(slide, aspect, img, optStr(spec, 'image_alt'));
  addShapes(slide, aspect, spec.shapes);
}

function buildSlide(spec: unknown, aspect: Aspect, first: boolean, n: number): Slide {
  if (!isObj(spec)) throw new Error(`Folie ${n}: muss ein Objekt sein.`);
  try {
    const layout = spec.layout === undefined ? (first ? 'title' : 'titleContent') : oneOf(spec.layout, LAYOUT_IDS, 'Layout');
    const slide = createSlide(layout, aspect);
    applyFields(slide, spec);
    applyCommon(slide, aspect, spec);
    return slide;
  } catch (err) {
    throw new Error(`Folie ${n}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Layout wechseln: Texte bleiben, soweit das neue Layout passende Felder hat; Zusatzelemente bleiben erhalten. */
function changeLayout(slide: Slide, layout: LayoutId, aspect: Aspect) {
  if (slide.data.layout === layout) return;
  const old = fieldDocs(slide);
  const fresh = createSlide(layout, aspect);
  const extras = slide.data.elements.filter((e) => !(e.type === 'text' && e.role !== 'free') && !(e.type === 'image' && !e.src && layoutOf(slide.data.layout).image));
  const keptImage = slide.data.elements.find((e) => e.type === 'image' && e.src);
  slide.data.layout = layout;
  slide.data.elements = [...fresh.data.elements, ...extras.filter((e) => e !== keptImage), ...(keptImage ? [keptImage] : [])];
  for (const [field, doc] of Object.entries(old)) {
    const idx = SLOTS[layout].indexOf(field);
    if (idx < 0 || !richText(doc).trim()) continue;
    const role = layoutOf(layout).placeholders[idx].role;
    const nth = layoutOf(layout).placeholders.slice(0, idx).filter((p) => p.role === role).length;
    const el = slide.data.elements.filter((e): e is TextElement => e.type === 'text' && e.role === role)[nth];
    if (el) el.doc = doc;
  }
}

/** Rich-Text je Feldname der Folie. */
function fieldDocs(slide: Slide): Record<string, RichDoc> {
  const out: Record<string, RichDoc> = {};
  const def = layoutOf(slide.data.layout);
  def.placeholders.forEach((p, i) => {
    const nth = def.placeholders.slice(0, i).filter((q) => q.role === p.role).length;
    const el = slide.data.elements.filter((e): e is TextElement => e.type === 'text' && e.role === p.role)[nth];
    if (el) out[SLOTS[slide.data.layout][i]] = el.doc;
  });
  return out;
}

/* ------------------------------------------------------------------ Lesen/Schreiben */

/** Offener Editor dieser Notiz (bei Präsentationsnotizen der unsichtbare hinter dem Folien-Editor). */
function openEditor(note: Note) {
  const active = getActiveNote();
  const ed = active?.note.id === note.id ? (active.editor ?? active.deckEditor ?? null) : null;
  return ed && !ed.isDestroyed ? ed : null;
}

function loadDeck(note: Note): Deck {
  const ed = openEditor(note);
  const live = ed ? JSON.stringify(ed.getJSON()) : null;
  const deck = deckFromContent(live ?? note.content);
  if (!deck || !isPresentationContent(live ?? note.content)) throw new Error('Diese Notiz ist keine Präsentation. Für Textnotizen read_note und append_to_note verwenden.');
  return deck;
}

async function saveDeck(note: Note, deck: Deck) {
  const doc = { type: 'doc', content: [deckToJSON(deck)] };
  const ed = openEditor(note);
  if (ed) {
    ed.commands.setContent(doc);
    return;
  }
  await storage.updateNote(note.id, { content: JSON.stringify(doc) });
  notifyNotesChanged();
}

function describeElement(el: SlideElement) {
  const base = { id: el.id, type: el.type, x: Math.round(el.x), y: Math.round(el.y), w: Math.round(el.w), h: Math.round(el.h) };
  if (el.type === 'text') return { ...base, role: el.role, text: richText(el.doc) };
  if (el.type === 'shape') return { ...base, shape: el.shape, fill: el.fill, ...(el.doc && richText(el.doc) ? { text: richText(el.doc) } : {}) };
  return { ...base, src: el.src, alt: el.alt };
}

function describeSlide(s: Slide, index: number) {
  const fields: Record<string, string> = {};
  for (const [k, doc] of Object.entries(fieldDocs(s))) fields[k] = richText(doc);
  return {
    index,
    id: s.id,
    layout: s.data.layout,
    title: slideTitle(s.data),
    fields,
    notes: s.data.notes,
    transition: s.data.transition.type,
    skipped: s.data.skip,
    elements: s.data.elements.map(describeElement),
  };
}

function slideAt(deck: Deck, v: unknown, what = 'index'): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= deck.slides.length) throw new Error(`„${what}“ muss eine Folienzahl von 0 bis ${deck.slides.length - 1} sein (0 = erste Folie).`);
  return v;
}

function applyOperation(deck: Deck, op: unknown, n: number) {
  if (!isObj(op)) throw new Error('Jede Operation muss ein Objekt mit „op“ sein.');
  const name = op.op;
  switch (name) {
    case 'add_slide': {
      const at = op.at === undefined ? deck.slides.length : num(op.at, 'at', 0, deck.slides.length);
      deck.slides.splice(at, 0, buildSlide(op, deck.aspect, deck.slides.length === 0 && at === 0, at + 1));
      return;
    }
    case 'update_slide': {
      const slide = deck.slides[slideAt(deck, op.index)];
      if (op.layout !== undefined) changeLayout(slide, oneOf(op.layout, LAYOUT_IDS, 'Layout'), deck.aspect);
      applyFields(slide, op);
      applyCommon(slide, deck.aspect, op);
      if (typeof op.skip === 'boolean') slide.data.skip = op.skip;
      return;
    }
    case 'delete_slide': {
      const i = slideAt(deck, op.index);
      if (deck.slides.length <= 1) throw new Error('Die letzte Folie kann nicht gelöscht werden.');
      deck.slides.splice(i, 1);
      return;
    }
    case 'duplicate_slide': {
      const i = slideAt(deck, op.index);
      deck.slides.splice(i + 1, 0, duplicateSlide(deck.slides[i]));
      return;
    }
    case 'move_slide': {
      const from = slideAt(deck, op.from, 'from');
      const to = slideAt(deck, op.to, 'to');
      deck.slides.splice(to, 0, ...deck.slides.splice(from, 1));
      return;
    }
    case 'set_theme':
      deck.theme = oneOf(op.theme, THEME_IDS as ThemeId[], 'Thema');
      return;
    default:
      throw new Error(`Unbekannte Operation „${String(name)}“ (Nr. ${n}). Erlaubt: add_slide, update_slide, delete_slide, duplicate_slide, move_slide, set_theme.`);
  }
}

/* ------------------------------------------------------------------ Werkzeuge */

export function presentationTools(h: PresentationHelpers): Record<string, Tool> {
  return {
    create_presentation: {
      description:
        'Legt eine neue Präsentation (Folien-Editor) an. „slides“ ist eine Liste von Folien; jede ist ein Objekt mit optionalem „layout“ ' +
        `(${LAYOUT_IDS.join(', ')}; Standard: erste Folie title, danach titleContent) und den Feldern des Layouts: ` +
        'title/subtitle (title, section), title/body (titleContent, imageText), title/left/right (twoColumns), quote/author (quote), title (titleOnly, statement); blank hat keine Felder. ' +
        'Text darf Markdown sein: Zeilen mit „- “ werden Aufzählung, „1. “ nummeriert, **fett**, *kursiv*. Dazu optional notes (Referentennotizen), transition, image_url (https), shapes (Formen in 1920×1080-Einheiten). ' +
        'Beispiel: {"title":"Quartal","theme":"dunkel","slides":[{"title":"Quartal Q3","subtitle":"Review"},{"title":"Ergebnisse","body":"- Umsatz **+12 %**\\n- Neue Kunden","notes":"Kurz halten"}]}. ' +
        'Danach mit read_presentation/update_presentation feinjustieren.',
      properties: {
        title: { ...str, description: 'Titel der Notiz.' },
        theme: { type: 'string', enum: THEME_IDS, description: 'Farb- und Schriftthema (Standard hell).' },
        aspect: { type: 'string', enum: ['16:9', '4:3'], description: 'Seitenverhältnis (Standard 16:9).' },
        parent_id: str,
        tags: { type: 'array', items: str },
        slides: { type: 'array', description: 'Folien in Reihenfolge, mindestens eine.', items: { type: 'object', properties: SLIDE_PROPS } },
      },
      required: ['title', 'slides'],
      write: true,
      async run(args) {
        const title = h.text(args, 'title');
        const theme = args.theme === undefined ? 'hell' : oneOf(args.theme, THEME_IDS as ThemeId[], 'Thema');
        const aspect = args.aspect === undefined ? '16:9' : oneOf(args.aspect, ['16:9', '4:3'] as Aspect[], 'Seitenverhältnis');
        if (!Array.isArray(args.slides) || !args.slides.length) throw new Error('„slides“ muss mindestens eine Folie enthalten.');
        if (args.slides.length > 200) throw new Error('Höchstens 200 Folien pro Aufruf.');
        const deck = newDeck('', { theme, aspect });
        deck.slides = args.slides.map((s, i) => buildSlide(s, aspect, i === 0, i + 1));
        const parentId = await h.parentOf(args);
        const { ids, all } = await h.tagIds(args);
        const note = await h.create({ title, content: JSON.stringify({ type: 'doc', content: [deckToJSON(deck)] }), tags: ids, parentId });
        return { ...(h.summary(note, all) as object), slides: deck.slides.length, kind: 'presentation' };
      },
    },
    read_presentation: {
      description:
        'Liest eine Präsentation strukturiert: Thema, Seitenverhältnis und je Folie index (ab 0), id, layout, title, fields (Textfelder), notes, transition und alle Elemente mit Typ, Position und Text. ' +
        'Zum Bearbeiten mit update_presentation. Für Textnotizen read_note verwenden.',
      properties: { id: str },
      required: ['id'],
      async run(args) {
        const note = await h.findNote(h.text(args, 'id'));
        const deck = loadDeck(note);
        return { id: note.id, title: note.title, theme: deck.theme, aspect: deck.aspect, slideCount: deck.slides.length, slides: deck.slides.map(describeSlide) };
      },
    },
    update_presentation: {
      description:
        'Ändert eine bestehende Präsentation mit einer Liste von „operations“, die der Reihe nach laufen (bei einem Fehler wird nichts gespeichert). Folien-Nummern („index“, „at“, „from“, „to“) zählen ab 0. Operationen: ' +
        '{"op":"add_slide","at":2,...Folienfelder} (ohne at ans Ende), ' +
        '{"op":"update_slide","index":1,"title"|"subtitle"|"body"|"left"|"right"|"quote"|"author"|"notes"|"transition"|"layout"|"image_url"|"shapes"|"skip"} (nur übergebene Felder ändern sich; Layoutwechsel behält passende Texte), ' +
        '{"op":"delete_slide","index":3}, {"op":"duplicate_slide","index":0}, {"op":"move_slide","from":3,"to":1}, {"op":"set_theme","theme":"dunkel"}. ' +
        'Folienfelder und Markdown wie bei create_presentation. Mindestens eine Folie bleibt immer. Vorher read_presentation aufrufen.',
      properties: {
        id: str,
        operations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['add_slide', 'update_slide', 'delete_slide', 'duplicate_slide', 'move_slide', 'set_theme'] },
              index: { type: 'number' },
              at: { type: 'number' },
              from: { type: 'number' },
              to: { type: 'number' },
              theme: { type: 'string', enum: THEME_IDS },
              skip: { type: 'boolean' },
              ...SLIDE_PROPS,
            },
            required: ['op'],
          },
        },
      },
      required: ['id', 'operations'],
      write: true,
      async run(args) {
        const note = await h.findNote(h.text(args, 'id'));
        const deck = loadDeck(note);
        if (!Array.isArray(args.operations) || !args.operations.length) throw new Error('„operations“ muss mindestens eine Operation enthalten.');
        if (args.operations.length > 200) throw new Error('Höchstens 200 Operationen pro Aufruf.');
        args.operations.forEach((op, i) => {
          try {
            applyOperation(deck, op, i + 1);
          } catch (err) {
            throw new Error(`Operation ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
          }
        });
        await saveDeck(note, deck);
        return { ok: true, slideCount: deck.slides.length, slides: deck.slides.map((s, i) => ({ index: i, id: s.id, title: slideTitle(s.data) })) };
      },
    },
  };
}
