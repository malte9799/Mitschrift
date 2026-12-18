/**
 * Datenmodell der Präsentationen (Folien-Editor).
 *
 * Gespeichert wird im normalen Notizinhalt (TipTap-JSON):
 *   presentation (attrs: theme, aspect) > presentationSlide+ (attrs: id, data: SlideData)
 * Eine Präsentationsnotiz ist eine Notiz, deren Inhalt nur aus diesem einen Block besteht.
 * Alle Koordinaten in logischen Einheiten: Breite 1920 (16:9) bzw. 1440 (4:3), Höhe immer 1080.
 *
 * Diese Datei ist reine Logik ohne React/DOM, damit sie getestet werden kann.
 */

export type Aspect = '16:9' | '4:3';
export const SLIDE_H = 1080;
export const slideWidth = (aspect: Aspect) => (aspect === '4:3' ? 1440 : 1920);

/* ------------------------------------------------------------------ Farben */

/**
 * Farbe eines Elements: Themenfarbe (`theme:text`, `theme:accent`, `theme:c1`…`theme:c6`, `theme:bg`, `theme:soft`)
 * oder eigene Farbe als CSS-Wert (`#RRGGBB`, `rgba(…)`). `'none'` = keine.
 */
export type ColorRef = string;
export type ThemeColorKey = 'bg' | 'text' | 'soft' | 'accent' | 'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6';

export interface Theme {
  id: ThemeId;
  name: string;
  dark: boolean;
  colors: Record<ThemeColorKey, string>;
  /** CSS-Hintergrund der Folie (Farbe oder Verlauf). */
  background: string;
  fonts: { heading: string; body: string };
  /** Gewicht der Überschriften. */
  headingWeight: number;
}

export type ThemeId = 'hell' | 'dunkel' | 'mitschrift' | 'papier' | 'kontrast' | 'verlauf';

const SANS = '"Instrument Sans", system-ui, sans-serif';
const SERIF = 'Georgia, "Iowan Old Style", "Times New Roman", serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
export const FONT_STACKS = { sans: SANS, serif: SERIF, mono: MONO } as const;

export const THEMES: Theme[] = [
  {
    id: 'hell',
    name: 'Hell',
    dark: false,
    colors: { bg: '#FFFFFF', text: '#1C1C1E', soft: '#6B6B70', accent: '#5B5BD6', c1: '#5B5BD6', c2: '#E5484D', c3: '#30A46C', c4: '#F76B15', c5: '#0091FF', c6: '#AB4ABA' },
    background: '#FFFFFF',
    fonts: { heading: SANS, body: SANS },
    headingWeight: 700,
  },
  {
    id: 'dunkel',
    name: 'Dunkel',
    dark: true,
    colors: { bg: '#141416', text: '#F4F4F5', soft: '#A1A1AA', accent: '#8B8BFF', c1: '#8B8BFF', c2: '#FF6B70', c3: '#4CC38A', c4: '#FF9A4D', c5: '#4DB5FF', c6: '#D68BE8' },
    background: '#141416',
    fonts: { heading: SANS, body: SANS },
    headingWeight: 700,
  },
  {
    id: 'mitschrift',
    name: 'Mitschrift',
    dark: true,
    colors: { bg: '#3E3EB8', text: '#FFFFFF', soft: '#D4D4FF', accent: '#FFD166', c1: '#FFD166', c2: '#FF8FA3', c3: '#7CE0B0', c4: '#FFB37A', c5: '#8FD3FF', c6: '#E3B5F5' },
    background: 'linear-gradient(135deg, #4A4AD0 0%, #2E2E99 100%)',
    fonts: { heading: SANS, body: SANS },
    headingWeight: 700,
  },
  {
    id: 'papier',
    name: 'Papier',
    dark: false,
    colors: { bg: '#F6F1E7', text: '#2B2620', soft: '#7A6F60', accent: '#B5502E', c1: '#B5502E', c2: '#3F6E8C', c3: '#6B8E4E', c4: '#C99A2E', c5: '#7D5A86', c6: '#4F7C74' },
    background: '#F6F1E7',
    fonts: { heading: SERIF, body: SERIF },
    headingWeight: 600,
  },
  {
    id: 'kontrast',
    name: 'Kontrast',
    dark: true,
    colors: { bg: '#000000', text: '#FFFFFF', soft: '#BDBDBD', accent: '#FFE600', c1: '#FFE600', c2: '#FF4D4D', c3: '#3DFF8C', c4: '#FF9F1C', c5: '#33C3FF', c6: '#FF66D9' },
    background: '#000000',
    fonts: { heading: SANS, body: SANS },
    headingWeight: 800,
  },
  {
    id: 'verlauf',
    name: 'Farbverlauf',
    dark: true,
    colors: { bg: '#1B1035', text: '#FFFFFF', soft: '#CFC5EA', accent: '#FF7AB6', c1: '#FF7AB6', c2: '#7AD7FF', c3: '#9BF0B5', c4: '#FFC27A', c5: '#B79CFF', c6: '#FF9E7A' },
    background: 'linear-gradient(140deg, #2B145E 0%, #6B1F7A 55%, #C2416B 100%)',
    fonts: { heading: SANS, body: SANS },
    headingWeight: 700,
  },
];

export function themeOf(id: string | undefined): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** Löst eine Farbangabe gegen das Thema auf. Unbekannte Themenschlüssel → Textfarbe. */
export function resolveColor(c: ColorRef | undefined, theme: Theme): string {
  if (!c || c === 'none') return 'transparent';
  if (c.startsWith('theme:')) return theme.colors[c.slice(6) as ThemeColorKey] ?? theme.colors.text;
  return c;
}

/* --------------------------------------------------------------- Elemente */

export type BuildEffect = 'appear' | 'fade' | 'fly' | 'zoom' | 'wipe';
export type BuildTrigger = 'click' | 'with' | 'after';
export type Direction = 'left' | 'right' | 'up' | 'down';

/** Aufbau (Animation beim Vorführen). Fehlt er, ist das Element sofort da. */
export interface Build {
  effect: BuildEffect;
  trigger: BuildTrigger;
  direction?: Direction;
  /** Dauer in ms. */
  duration: number;
  /** Verzögerung in ms. */
  delay: number;
  /** Reihenfolge innerhalb der Folie (aufsteigend). */
  order: number;
}

interface ElementBase {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Grad, im Uhrzeigersinn. */
  rotation: number;
  /** 0–1. */
  opacity: number;
  locked?: boolean;
  build?: Build;
}

export type TextRole = 'title' | 'subtitle' | 'body' | 'free';
export type FontKey = 'heading' | 'body' | 'sans' | 'serif' | 'mono';

/** Absatz-Inhalt eines Textfelds: kleines TipTap-JSON (doc > paragraph|heading|bulletList|orderedList). */
export interface RichDoc {
  type: 'doc';
  content?: unknown[];
}

export interface TextStyle {
  font: FontKey;
  /** In logischen Einheiten (px bei 1920er Breite). */
  size: number;
  weight: number;
  color: ColorRef;
  align: 'left' | 'center' | 'right' | 'justify';
  valign: 'top' | 'middle' | 'bottom';
  /** Zeilenhöhe als Faktor. */
  lineHeight: number;
  /** Text verkleinert sich, bis er in den Rahmen passt. */
  autoFit: boolean;
}

export interface TextElement extends ElementBase {
  type: 'text';
  role: TextRole;
  doc: RichDoc;
  style: TextStyle;
  /** Hintergrund des Textfelds. */
  fill?: ColorRef;
}

export type ShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'triangle' | 'diamond' | 'arrow' | 'line' | 'star' | 'bubble';

export interface Stroke {
  color: ColorRef;
  width: number;
  dash: 'solid' | 'dashed' | 'dotted';
}

export interface ShapeElement extends ElementBase {
  type: 'shape';
  shape: ShapeKind;
  fill: ColorRef;
  stroke: Stroke;
  /** Eckenradius für roundRect (Einheiten). */
  radius: number;
  /** Optionaler Text in der Form. */
  doc?: RichDoc;
  style?: TextStyle;
}

export interface ImageElement extends ElementBase {
  type: 'image';
  /** `file:<id>` (StoredImage) oder https-URL. */
  src: string;
  alt: string;
  fit: 'cover' | 'contain';
  radius: number;
}

export type SlideElement = TextElement | ShapeElement | ImageElement;
export type ElementType = SlideElement['type'];

/* ------------------------------------------------------------------ Folie */

export type TransitionType = 'none' | 'fade' | 'slide' | 'push' | 'zoom' | 'wipe' | 'magic';

/** Einstellungen für „Morphen“ (Übergang `magic`). Fehlt das Feld: automatisch, ganze Objekte. */
export interface MorphOptions {
  /** `auto`: ähnliche Objekte werden zugeordnet; `id`: nur Objekte mit gleicher Kennung. */
  match: 'auto' | 'id';
  /** Wie Text bewegt wird: ganze Textfelder, Wort für Wort oder Zeichen für Zeichen. */
  text: 'object' | 'word' | 'char';
}

export const DEFAULT_MORPH: MorphOptions = { match: 'auto', text: 'object' };

export interface Transition {
  morph?: MorphOptions;
  type: TransitionType;
  /** ms */
  duration: number;
  direction: Direction;
}

export type Background =
  | { kind: 'theme' }
  | { kind: 'color'; color: ColorRef }
  | { kind: 'gradient'; from: ColorRef; to: ColorRef; angle: number }
  | { kind: 'image'; src: string; dim: number };

export type LayoutId = 'title' | 'titleContent' | 'section' | 'twoColumns' | 'titleOnly' | 'imageText' | 'quote' | 'statement' | 'blank';

export interface SlideData {
  layout: LayoutId;
  background: Background;
  transition: Transition;
  /** Referentennotizen, reiner Text. */
  notes: string;
  /** Beim Vorführen überspringen. */
  skip: boolean;
  elements: SlideElement[];
}

export interface Slide {
  id: string;
  data: SlideData;
}

export interface DeckAttrs {
  theme: ThemeId;
  aspect: Aspect;
}

export interface Deck extends DeckAttrs {
  slides: Slide[];
}

/* ------------------------------------------------------------- Standards */

export const DEFAULT_TRANSITION: Transition = { type: 'fade', duration: 400, direction: 'left' };
export const DEFAULT_DECK: DeckAttrs = { theme: 'hell', aspect: '16:9' };

export const TRANSITIONS: { id: TransitionType; label: string; directional: boolean }[] = [
  { id: 'none', label: 'Keiner', directional: false },
  { id: 'fade', label: 'Überblenden', directional: false },
  { id: 'slide', label: 'Schieben', directional: true },
  { id: 'push', label: 'Verdrängen', directional: true },
  { id: 'zoom', label: 'Zoomen', directional: false },
  { id: 'wipe', label: 'Wischen', directional: true },
  { id: 'magic', label: 'Morphen (Magisch bewegen)', directional: false },
];

export const BUILD_EFFECTS: { id: BuildEffect; label: string; directional: boolean }[] = [
  { id: 'appear', label: 'Erscheinen', directional: false },
  { id: 'fade', label: 'Einblenden', directional: false },
  { id: 'fly', label: 'Hineinfliegen', directional: true },
  { id: 'zoom', label: 'Vergrößern', directional: false },
  { id: 'wipe', label: 'Wischen', directional: true },
];

export const SHAPES: { id: ShapeKind; label: string }[] = [
  { id: 'rect', label: 'Rechteck' },
  { id: 'roundRect', label: 'Abgerundet' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'triangle', label: 'Dreieck' },
  { id: 'diamond', label: 'Raute' },
  { id: 'arrow', label: 'Pfeil' },
  { id: 'line', label: 'Linie' },
  { id: 'star', label: 'Stern' },
  { id: 'bubble', label: 'Sprechblase' },
];

let idCounter = 0;
/** Kurze, zufällige ID (Folien und Elemente). */
export function newId(prefix = 'e'): string {
  idCounter = (idCounter + 1) % 1296;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/* ---------------------------------------------------------------- Rich-Text */

/** Rich-Text aus reinem Text, je Zeile ein Absatz. */
export function richFromText(text: string): RichDoc {
  const lines = text.split('\n');
  return {
    type: 'doc',
    content: lines.map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' })),
  };
}

/** Reiner Text eines Rich-Text-Dokuments (Absätze durch Zeilenumbruch getrennt). */
export function richText(doc: RichDoc | undefined): string {
  if (!doc?.content) return '';
  const blocks: string[] = [];
  const walk = (n: unknown, out: string[]) => {
    const node = n as { type?: string; text?: string; content?: unknown[] };
    if (node.type === 'text') out.push(node.text ?? '');
    else if (node.type === 'hardBreak') out.push('\n');
    node.content?.forEach((c) => walk(c, out));
  };
  const block = (n: unknown) => {
    const node = n as { type?: string; content?: unknown[] };
    if (node.type === 'bulletList' || node.type === 'orderedList') node.content?.forEach((li) => (li as { content?: unknown[] }).content?.forEach(block));
    else {
      const out: string[] = [];
      walk(node, out);
      blocks.push(out.join(''));
    }
  };
  doc.content.forEach(block);
  return blocks.join('\n');
}

export const isRichEmpty = (doc: RichDoc | undefined) => !richText(doc).trim();

/* ------------------------------------------------------------------ Layouts */

/** Rahmen in Anteilen der Folie (0–1), unabhängig vom Seitenverhältnis. */
interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Placeholder {
  role: TextRole;
  frame: Frame;
  size: number;
  align?: TextStyle['align'];
  valign?: TextStyle['valign'];
  color?: ColorRef;
  /** Startinhalt als Aufzählung. */
  bullets?: boolean;
}

export interface LayoutDef {
  id: LayoutId;
  label: string;
  placeholders: Placeholder[];
  /** Bild-Platzhalter (leeres Bild-Feld). */
  image?: Frame;
}

export const LAYOUTS: LayoutDef[] = [
  {
    id: 'title',
    label: 'Titel',
    placeholders: [
      { role: 'title', frame: { x: 0.08, y: 0.3, w: 0.84, h: 0.24 }, size: 104, align: 'center', valign: 'bottom' },
      { role: 'subtitle', frame: { x: 0.12, y: 0.57, w: 0.76, h: 0.12 }, size: 44, align: 'center', valign: 'top', color: 'theme:soft' },
    ],
  },
  {
    id: 'titleContent',
    label: 'Titel und Inhalt',
    placeholders: [
      { role: 'title', frame: { x: 0.06, y: 0.07, w: 0.88, h: 0.15 }, size: 72, valign: 'bottom' },
      { role: 'body', frame: { x: 0.06, y: 0.27, w: 0.88, h: 0.63 }, size: 40, bullets: true },
    ],
  },
  {
    id: 'section',
    label: 'Abschnitt',
    placeholders: [
      { role: 'title', frame: { x: 0.08, y: 0.36, w: 0.84, h: 0.2 }, size: 96, valign: 'bottom' },
      { role: 'subtitle', frame: { x: 0.08, y: 0.58, w: 0.84, h: 0.1 }, size: 40, color: 'theme:accent' },
    ],
  },
  {
    id: 'twoColumns',
    label: 'Zwei Spalten',
    placeholders: [
      { role: 'title', frame: { x: 0.06, y: 0.07, w: 0.88, h: 0.15 }, size: 72, valign: 'bottom' },
      { role: 'body', frame: { x: 0.06, y: 0.27, w: 0.42, h: 0.63 }, size: 36, bullets: true },
      { role: 'body', frame: { x: 0.52, y: 0.27, w: 0.42, h: 0.63 }, size: 36, bullets: true },
    ],
  },
  {
    id: 'titleOnly',
    label: 'Nur Titel',
    placeholders: [{ role: 'title', frame: { x: 0.06, y: 0.07, w: 0.88, h: 0.15 }, size: 72, valign: 'bottom' }],
  },
  {
    id: 'imageText',
    label: 'Bild und Text',
    placeholders: [
      { role: 'title', frame: { x: 0.54, y: 0.14, w: 0.4, h: 0.2 }, size: 64, valign: 'bottom' },
      { role: 'body', frame: { x: 0.54, y: 0.38, w: 0.4, h: 0.5 }, size: 34 },
    ],
    image: { x: 0, y: 0, w: 0.48, h: 1 },
  },
  {
    id: 'quote',
    label: 'Zitat',
    placeholders: [
      { role: 'body', frame: { x: 0.12, y: 0.22, w: 0.76, h: 0.4 }, size: 64, align: 'center', valign: 'middle' },
      { role: 'subtitle', frame: { x: 0.12, y: 0.66, w: 0.76, h: 0.08 }, size: 34, align: 'center', color: 'theme:soft' },
    ],
  },
  {
    id: 'statement',
    label: 'Großes Statement',
    placeholders: [{ role: 'title', frame: { x: 0.08, y: 0.2, w: 0.84, h: 0.6 }, size: 120, align: 'center', valign: 'middle' }],
  },
  { id: 'blank', label: 'Leer', placeholders: [] },
];

export const layoutOf = (id: LayoutId) => LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[1];

/** Text, der in einem leeren Platzhalter im Editor steht (beim Vorführen unsichtbar). */
export const PLACEHOLDER_TEXT: Record<TextRole, string> = {
  title: 'Titel hinzufügen',
  subtitle: 'Untertitel hinzufügen',
  body: 'Text hinzufügen',
  free: 'Text',
};

export function defaultTextStyle(role: TextRole, overrides: Partial<TextStyle> = {}): TextStyle {
  const heading = role === 'title';
  return {
    font: heading ? 'heading' : 'body',
    size: heading ? 72 : role === 'subtitle' ? 40 : 36,
    weight: heading ? 0 /* 0 = Gewicht aus dem Thema */ : 400,
    color: 'theme:text',
    align: 'left',
    valign: 'top',
    lineHeight: heading ? 1.1 : 1.35,
    autoFit: true,
    ...overrides,
  };
}

const EMPTY_BULLETS: RichDoc = { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }] };
const EMPTY_DOC: RichDoc = { type: 'doc', content: [{ type: 'paragraph' }] };

function frameToUnits(f: Frame, aspect: Aspect) {
  const W = slideWidth(aspect);
  return { x: Math.round(f.x * W), y: Math.round(f.y * SLIDE_H), w: Math.round(f.w * W), h: Math.round(f.h * SLIDE_H) };
}

/** Neue Folie mit den Platzhaltern des Layouts. */
export function createSlide(layout: LayoutId, aspect: Aspect, texts: Partial<Record<number, string>> = {}): Slide {
  const def = layoutOf(layout);
  const elements: SlideElement[] = def.placeholders.map((p, i) => {
    const text = texts[i];
    return {
      id: newId(),
      type: 'text',
      role: p.role,
      ...frameToUnits(p.frame, aspect),
      rotation: 0,
      opacity: 1,
      doc: text !== undefined ? richFromText(text) : p.bullets ? structuredClone(EMPTY_BULLETS) : structuredClone(EMPTY_DOC),
      style: defaultTextStyle(p.role, { size: p.size, align: p.align ?? 'left', valign: p.valign ?? 'top', color: p.color ?? 'theme:text' }),
    } satisfies TextElement;
  });
  if (def.image) {
    elements.unshift({ id: newId(), type: 'image', src: '', alt: '', fit: 'cover', radius: 0, ...frameToUnits(def.image, aspect), rotation: 0, opacity: 1 });
  }
  return {
    id: newId('s'),
    data: { layout, background: { kind: 'theme' }, transition: { ...DEFAULT_TRANSITION }, notes: '', skip: false, elements },
  };
}

/** Kopie einer Folie mit neuer Folien-ID; Element-IDs bleiben gleich, damit „Magisch bewegen“ sie zuordnen kann. */
export function duplicateSlide(s: Slide): Slide {
  return { id: newId('s'), data: structuredClone(s.data) };
}

/** Kopie eines Elements mit neuer ID, versetzt. */
export function duplicateElement<T extends SlideElement>(el: T, offset = 40): T {
  return { ...structuredClone(el), id: newId(), x: el.x + offset, y: el.y + offset };
}

export function createTextElement(aspect: Aspect, at?: { x: number; y: number }): TextElement {
  const W = slideWidth(aspect);
  const w = 720;
  const h = 120;
  return {
    id: newId(),
    type: 'text',
    role: 'free',
    x: at?.x ?? Math.round((W - w) / 2),
    y: at?.y ?? Math.round((SLIDE_H - h) / 2),
    w,
    h,
    rotation: 0,
    opacity: 1,
    doc: structuredClone(EMPTY_DOC),
    style: defaultTextStyle('free', { autoFit: false }),
  };
}

export function createShapeElement(shape: ShapeKind, aspect: Aspect, at?: { x: number; y: number }): ShapeElement {
  const W = slideWidth(aspect);
  const line = shape === 'line';
  const w = line ? 480 : shape === 'arrow' ? 480 : 360;
  const h = line ? 0 : shape === 'arrow' ? 200 : 360;
  return {
    id: newId(),
    type: 'shape',
    shape,
    x: at?.x ?? Math.round((W - w) / 2),
    y: at?.y ?? Math.round((SLIDE_H - h) / 2),
    w,
    h,
    rotation: 0,
    opacity: 1,
    fill: line ? 'none' : 'theme:accent',
    stroke: { color: line ? 'theme:text' : 'none', width: line ? 6 : 0, dash: 'solid' },
    radius: shape === 'roundRect' ? 40 : 0,
  };
}

export function createImageElement(src: string, natural: { w: number; h: number }, aspect: Aspect): ImageElement {
  const W = slideWidth(aspect);
  const scale = Math.min(1, (W * 0.6) / natural.w, (SLIDE_H * 0.6) / natural.h);
  const w = Math.round(natural.w * scale);
  const h = Math.round(natural.h * scale);
  return { id: newId(), type: 'image', src, alt: '', fit: 'cover', radius: 0, x: Math.round((W - w) / 2), y: Math.round((SLIDE_H - h) / 2), w, h, rotation: 0, opacity: 1 };
}

/* ------------------------------------------------------------ JSON / Doc */

/** TipTap-JSON des `presentation`-Knotens. */
export interface PresentationJSON {
  type: 'presentation';
  attrs?: Partial<DeckAttrs>;
  content?: { type: 'presentationSlide'; attrs?: { id?: string; data?: SlideData } }[];
}

export function deckToJSON(deck: Deck): PresentationJSON {
  return {
    type: 'presentation',
    attrs: { theme: deck.theme, aspect: deck.aspect },
    content: deck.slides.map((s) => ({ type: 'presentationSlide', attrs: { id: s.id, data: s.data } })),
  };
}

export function deckFromJSON(json: PresentationJSON): Deck {
  return {
    theme: (json.attrs?.theme as ThemeId) ?? DEFAULT_DECK.theme,
    aspect: json.attrs?.aspect === '4:3' ? '4:3' : '16:9',
    slides: (json.content ?? []).map((c) => ({ id: c.attrs?.id || newId('s'), data: normalizeSlide(c.attrs?.data) })),
  };
}

/** Füllt fehlende Felder auf (ältere oder von Hand bearbeitete Daten). */
export function normalizeSlide(d: Partial<SlideData> | undefined): SlideData {
  return {
    layout: d?.layout ?? 'blank',
    background: d?.background ?? { kind: 'theme' },
    transition: { ...DEFAULT_TRANSITION, ...(d?.transition ?? {}) },
    notes: d?.notes ?? '',
    skip: !!d?.skip,
    elements: Array.isArray(d?.elements) ? d.elements : [],
  };
}

/** Neue Präsentation: eine Titelfolie. */
export function newDeck(title = '', attrs: Partial<DeckAttrs> = {}): Deck {
  const a = { ...DEFAULT_DECK, ...attrs };
  return { ...a, slides: [createSlide('title', a.aspect, title ? { 0: title } : {})] };
}

/** Notizinhalt (TipTap-Doc als String) für eine neue Präsentationsnotiz. */
export function presentationNoteContent(title = '', attrs: Partial<DeckAttrs> = {}): string {
  return JSON.stringify({ type: 'doc', content: [deckToJSON(newDeck(title, attrs))] });
}

const isEmptyParagraph = (n: { type?: string; content?: unknown[] }) => n.type === 'paragraph' && !n.content?.length;

/** Ist das TipTap-Doc eine Präsentationsnotiz (nur ein `presentation`-Block, höchstens leere Absätze daneben)? */
export function isPresentationDoc(doc: { type?: string; content?: { type?: string; content?: unknown[] }[] } | null | undefined): boolean {
  const blocks = (doc?.content ?? []).filter((n) => !isEmptyParagraph(n));
  return blocks.length === 1 && blocks[0].type === 'presentation';
}

/** Schnelle Prüfung am gespeicherten Inhalt (ohne Parsen, wenn es sicher keine ist). */
export function isPresentationContent(content: string | undefined): boolean {
  if (!content || !content.includes('"presentation"')) return false;
  try {
    return isPresentationDoc(JSON.parse(content));
  } catch {
    return false;
  }
}

/** Präsentation aus einem gespeicherten Notizinhalt (erster `presentation`-Block). */
export function deckFromContent(content: string): Deck | null {
  try {
    const doc = JSON.parse(content) as { content?: PresentationJSON[] };
    const node = doc.content?.find((n) => n.type === 'presentation');
    return node ? deckFromJSON(node) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------- Text/Suche */

/** Texte einer Folie in Lesereihenfolge (oben nach unten, links nach rechts). */
export function slideTexts(data: SlideData): string[] {
  return [...data.elements]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((el) => (el.type === 'text' || el.type === 'shape' ? richText(el.doc) : ''))
    .filter((t) => t.trim());
}

/** Titel einer Folie (erstes Titel-Feld, sonst erster Text). */
export function slideTitle(data: SlideData): string {
  const t = data.elements.find((e): e is TextElement => e.type === 'text' && e.role === 'title' && !isRichEmpty(e.doc));
  return (t ? richText(t.doc) : slideTexts(data)[0] ?? '').split('\n')[0];
}

/** Ganzer Text einer Präsentation (Suche, Vorschau, Export). */
export function deckText(deck: Deck, withNotes = true): string {
  return deck.slides
    .map((s) => [...slideTexts(s.data), ...(withNotes && s.data.notes.trim() ? [s.data.notes] : [])].join('\n'))
    .filter(Boolean)
    .join('\n\n');
}

/** Markdown: je Folie ein Abschnitt. */
export function deckMarkdown(deck: Deck): string {
  return deck.slides
    .map((s, i) => {
      const [title, ...rest] = slideTexts(s.data);
      const head = `### Folie ${i + 1}${title ? `: ${title.split('\n')[0]}` : ''}`;
      const body = [...(title?.includes('\n') ? [title.split('\n').slice(1).join('\n')] : []), ...rest].join('\n\n');
      const notes = s.data.notes.trim() ? `\n\n> Notizen: ${s.data.notes.trim().replace(/\n/g, '\n> ')}` : '';
      return `${head}${body ? `\n\n${body}` : ''}${notes}`;
    })
    .join('\n\n');
}

/* ------------------------------------------------------------- Geometrie */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Umschließender Rahmen mehrerer Elemente (ohne Drehung). */
export function boundsOf(els: Box[]): Box | null {
  if (!els.length) return null;
  const x1 = Math.min(...els.map((e) => e.x));
  const y1 = Math.min(...els.map((e) => e.y));
  const x2 = Math.max(...els.map((e) => e.x + e.w));
  const y2 = Math.max(...els.map((e) => e.y + e.h));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export interface SnapResult {
  dx: number;
  dy: number;
  /** Hilfslinien in Folien-Einheiten: senkrecht bei x, waagrecht bei y. */
  guides: { x: number[]; y: number[] };
}

/**
 * Einrasten beim Verschieben: Kanten und Mitte von `box` an Folienmitte/-rand und an anderen Elementen.
 * `threshold` in Einheiten. Gibt die Korrektur und die anzuzeigenden Hilfslinien zurück.
 */
export function snapBox(box: Box, others: Box[], slideW: number, threshold: number): SnapResult {
  const xs = [0, slideW / 2, slideW, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
  const ys = [0, SLIDE_H / 2, SLIDE_H, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
  const pick = (cands: number[], points: number[]) => {
    let best: { d: number; at: number } | null = null;
    for (const p of points)
      for (const c of cands) {
        const d = c - p;
        if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: c };
      }
    return best;
  };
  const bx = pick(xs, [box.x, box.x + box.w / 2, box.x + box.w]);
  const by = pick(ys, [box.y, box.y + box.h / 2, box.y + box.h]);
  const dx = bx?.d ?? 0;
  const dy = by?.d ?? 0;
  const moved = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  const gx = xs.filter((c) => [moved.x, moved.x + moved.w / 2, moved.x + moved.w].some((p) => near(p, c)));
  const gy = ys.filter((c) => [moved.y, moved.y + moved.h / 2, moved.y + moved.h].some((p) => near(p, c)));
  return { dx, dy, guides: { x: [...new Set(gx)], y: [...new Set(gy)] } };
}

/** Sortiert Aufbauten in Schritte: jeder „beim Klick“ beginnt einen neuen Schritt. */
export function buildSteps(data: SlideData): SlideElement[][] {
  const built = data.elements.filter((e) => e.build).sort((a, b) => a.build!.order - b.build!.order);
  const steps: SlideElement[][] = [];
  for (const el of built) {
    if (el.build!.trigger === 'click' || !steps.length) steps.push([el]);
    else steps[steps.length - 1].push(el);
  }
  return steps;
}
