import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { Plugin } from '@tiptap/pm/state';
import { jsonAttr } from '../jsonAttr';
import { DEFAULT_DECK, deckToJSON, newDeck, normalizeSlide, type SlideData } from './model';
import { PresentationView } from './PresentationView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    presentation: {
      /** Fügt eine eingebettete Präsentation (eine Titelfolie) ein und öffnet den Editor. */
      insertPresentation: () => ReturnType;
    };
  }
}

/** Eine frisch eingefügte Präsentation öffnet sofort den Folien-Editor. */
let openNextOnMount = false;
export function takeOpenOnMount(): boolean {
  const open = openNextOnMount;
  openNextOnMount = false;
  return open;
}

/**
 * Eine Folie. Eigener Knoten je Folie, damit Sync (Yjs) Änderungen an verschiedenen Folien zusammenführt.
 * Wird nie selbst angezeigt – der `presentation`-Knoten zeichnet alles.
 */
export const PresentationSlideNode = Node.create({
  name: 'presentationSlide',
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    return {
      id: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-id') ?? '',
        renderHTML: (a) => ({ 'data-id': a.id }),
      },
      data: {
        ...jsonAttr<SlideData>('data', normalizeSlide(undefined)),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-presentation-slide]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-presentation-slide': '', hidden: '' })];
  },
});

/**
 * Präsentation: Folien mit frei platzierten Textfeldern, Formen und Bildern.
 * Allein in einer Notiz = Präsentationsnotiz (eigener Editor statt Fließtext); im Text = eingebetteter Block.
 */
export const PresentationNode = Node.create({
  name: 'presentation',
  group: 'block',
  content: 'presentationSlide+',
  atom: true,
  selectable: true,
  draggable: true,
  isolating: true,

  addAttributes() {
    return {
      theme: {
        default: DEFAULT_DECK.theme,
        parseHTML: (el) => el.getAttribute('data-theme') ?? DEFAULT_DECK.theme,
        renderHTML: (a) => ({ 'data-theme': a.theme }),
      },
      aspect: {
        default: DEFAULT_DECK.aspect,
        parseHTML: (el) => (el.getAttribute('data-aspect') === '4:3' ? '4:3' : '16:9'),
        renderHTML: (a) => ({ 'data-aspect': a.aspect }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-presentation]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-presentation': '' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PresentationView);
  },

  addProseMirrorPlugins() {
    // Sicherheitsnetz: Solange der Folien-Editor offen ist (Vollfenster aus einer Textnotiz) oder der Text-Editor
    // unsichtbar läuft (Präsentationsnotiz), gehören Tasten, Eingaben, Einfügen und Ablegen nicht dem Text-Editor –
    // sonst könnte z. B. Rücktaste die ganze Präsentation löschen. Die Folien-Änderungen laufen direkt als Transaktion.
    const blocked = (view: { dom: Element }) => !!view.dom.closest('[hidden]') || !!document.querySelector('.b-presentation-window');
    return [
      new Plugin({
        props: {
          handleKeyDown: (view) => blocked(view),
          handleTextInput: (view) => blocked(view),
          handlePaste: (view) => blocked(view),
          handleDrop: (view) => blocked(view),
        },
      }),
    ];
  },

  addCommands() {
    return {
      insertPresentation:
        () =>
        ({ commands, dispatch }) => {
          openNextOnMount = !!dispatch;
          const ok = commands.insertContent(deckToJSON(newDeck()));
          if (!ok) openNextOnMount = false;
          return ok;
        },
    };
  },
});
