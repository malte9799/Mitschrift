import { Extension, Mark, type Editor } from '@tiptap/core';
import { markerEdge } from './markerEdge';

/**
 * Farben der Text-Toolbar. Marker: eigene Mark `highlight`, durchscheinend, damit die Schrift
 * hell wie dunkel lesbar bleibt. Textfarbe: einfarbig (`color`) oder als Verlauf (`gradient`).
 */
export interface Swatch {
  label: string;
  /** So sieht das Farbfeld aus. */
  swatch: string;
  /** So steht die Farbe im Dokument. */
  value: string;
}

const marker = (label: string, hex: string): Swatch => {
  const n = parseInt(hex.slice(1), 16);
  return { label, swatch: hex, value: `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, 0.38)` };
};

export const HIGHLIGHTS = [
  marker('Gelb', '#FBF150'),
  marker('Limette', '#A8E447'),
  marker('Türkis', '#5FD3BC'),
  marker('Blau', '#669FF7'),
  marker('Magenta', '#DD70FA'),
  marker('Rot', '#EF6E6C'),
  marker('Orange', '#F29136'),
];
export const MORE_HIGHLIGHTS = [
  marker('Grün', '#30A46C'),
  marker('Cyan', '#22C3E6'),
  marker('Indigo', '#6E6AF0'),
  marker('Lila', '#8E4EC6'),
  marker('Pink', '#EC4899'),
  marker('Braun', '#A9754F'),
  marker('Grau', '#8E8E93'),
];

const gradient = (label: string, from: string, to: string): Swatch => {
  const value = `linear-gradient(90deg, ${from}, ${to})`;
  return { label, swatch: value, value };
};

export const GRADIENTS = [
  gradient('Himmel', '#9ADCF2', '#7FB2F0'),
  gradient('Aurora', '#6FE3F5', '#E57BEA'),
  gradient('Koralle', '#EF6A62', '#F08AAE'),
  gradient('Sonnenuntergang', '#F2857A', '#FBDD8B'),
  gradient('Lagune', '#6FE0E6', '#F0778F'),
  gradient('Gold', '#F8E0B0', '#CFA654'),
];

export const TEXT_COLORS: Swatch[] = (
  [
    ['Grau', '#8E8E93'],
    ['Rot', '#E5484D'],
    ['Orange', '#F07A1A'],
    ['Gelb', '#D9A400'],
    ['Grün', '#30A46C'],
    ['Türkis', '#0FA3A3'],
    ['Blau', '#3E7BFA'],
    ['Indigo', '#5B5BD6'],
    ['Lila', '#8E4EC6'],
    ['Pink', '#D6409F'],
    ['Braun', '#A9754F'],
  ] as const
).map(([label, hex]) => ({ label, swatch: hex, value: hex }));

/** Nur Verläufe dieser Form kommen aus eingefügtem HTML und gehen in Exporte. */
export const safeGradient = (g: unknown) => (typeof g === 'string' && /^linear-gradient\(90deg, #[0-9a-f]{6}, #[0-9a-f]{6}\)$/i.test(g) ? g : null);

/** Verlauf auf die Schrift. */
export const gradientStyle = (g: string) => `background-image: ${g}; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent`;

const plain = (c: unknown) => (typeof c === 'string' ? c.replace(/\s/g, '').toLowerCase() : '');
export const sameColor = (a: string | null, b: string | null) => plain(a) === plain(b);

const style = (editor: Editor, name: string) => (editor.getAttributes('textStyle')[name] as string | undefined) ?? null;
export const highlightOf = (editor: Editor) => (editor.getAttributes('highlight').color as string | undefined) ?? null;
export const colorOf = (editor: Editor) => style(editor, 'gradient') ?? style(editor, 'color');

let last = HIGHLIGHTS[0].value;

/** Markiert in `color`; dieselbe Farbe noch einmal (oder `null`) entfernt die Markierung. */
export function toggleHighlight(editor: Editor, color: string | null = last) {
  const chain = editor.chain().focus();
  if (!color || sameColor(highlightOf(editor), color)) chain.unsetMark('highlight').run();
  else {
    last = color;
    chain.setMark('highlight', { color }).run();
  }
}

/** Textfarbe oder Verlauf; die beiden lösen einander ab. `null`: wieder normale Schrift. */
export function setTextColor(editor: Editor, value: string | null) {
  const isGradient = !!safeGradient(value);
  editor
    .chain()
    .focus()
    .setMark('textStyle', { color: isGradient ? null : value, gradient: isGradient ? value : null })
    .removeEmptyTextStyle()
    .run();
}

const safeMarker = (c: unknown) => (typeof c === 'string' && /^rgba?\([\d\s.,%]+\)$/i.test(c) ? c : null);

/**
 * Der Marker. Die hohe Priorität macht ihn zur äußersten Formatierung: ein Kasten umschließt auch Stücke
 * mit verschiedener Textfarbe, fett oder verlinkt, statt an jeder Grenze neu anzufangen.
 */
export const HighlightMark = Mark.create({
  name: 'highlight',
  priority: 1100,
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => safeMarker(el.getAttribute('data-highlight')),
        renderHTML: (attrs) => {
          const c = safeMarker(attrs.color);
          return c ? { 'data-highlight': c, style: `background-color: ${c}` } : {};
        },
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-highlight]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },
  addProseMirrorPlugins() {
    return [markerEdge(this.type)];
  },
});

/** Textverläufe und das Marker-Kürzel. */
export const TextColors = Extension.create({
  name: 'textColors',
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          gradient: {
            default: null,
            parseHTML: (el) => safeGradient(el.getAttribute('data-gradient')),
            renderHTML: (attrs) => {
              const g = safeGradient(attrs.gradient);
              return g ? { 'data-gradient': g, style: gradientStyle(g) } : {};
            },
          },
        },
      },
    ];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-h': () => {
        toggleHighlight(this.editor);
        return true;
      },
    };
  },
});
