import { editorBlocked } from '@/blocks/workspace/useBlockWindow';
import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { DEFAULT_PAGE, inkToJSON, newPage } from './model';
import { InkView } from './InkView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    ink: {
      /** Fügt eine eingebettete Handschrift (eine Seite) ein und öffnet den Vollbild-Editor. */
      insertInk: () => ReturnType;
    };
  }
}

/** Eine frisch eingefügte Handschrift öffnet sofort den Vollbild-Editor. */
let openNextOnMount = false;
export function takeOpenOnMount(): boolean {
  const open = openNextOnMount;
  openNextOnMount = false;
  return open;
}

/**
 * Handschrift-Knoten. Die Notiz zeichnet sie mit eigenem Editor (`InkWorkspace`, über `renderBody`);
 * der TipTap-Editor läuft versteckt mit und sorgt für Speichern, Sync und Rückgängig.
 */

/** Ein Strich. Eigener Knoten je Strich: Yjs führt gleichzeitige Striche zusammen, Updates bleiben klein. */
export const InkStrokeNode = Node.create({
  name: 'inkStroke',
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    const plain = (name: string, def: unknown) => ({
      default: def,
      parseHTML: (el: HTMLElement) => {
        const v = el.getAttribute(`data-${name}`);
        if (v === null) return def;
        return typeof def === 'number' ? Number(v) : typeof def === 'boolean' ? v === 'true' : v;
      },
      renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: String(a[name]) }),
    });
    return {
      id: plain('id', ''),
      tool: plain('tool', 'ball'),
      color: plain('color', '#1f2328'),
      width: plain('width', 1.8),
      pts: plain('pts', ''),
      shape: plain('shape', false),
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-ink-stroke]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-ink-stroke': '', hidden: '' })];
  },
});

/** Eine Seite mit Papier-Vorlage. */
export const InkPageNode = Node.create({
  name: 'inkPage',
  content: 'inkStroke*',
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    const plain = (name: string, def: string) => ({
      default: def,
      parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? def,
      renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: String(a[name]) }),
    });
    return {
      id: plain('id', ''),
      template: plain('template', DEFAULT_PAGE.template),
      size: plain('size', DEFAULT_PAGE.size),
      orientation: plain('orientation', DEFAULT_PAGE.orientation),
      color: plain('color', DEFAULT_PAGE.color),
      bg: plain('bg', ''),
      w: { default: 0, parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-w')) || 0, renderHTML: (a: Record<string, unknown>) => ({ 'data-w': String(a.w) }) },
      h: { default: 0, parseHTML: (el: HTMLElement) => Number(el.getAttribute('data-h')) || 0, renderHTML: (a: Record<string, unknown>) => ({ 'data-h': String(a.h) }) },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-ink-page]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-ink-page': '' }), 0];
  },
});

/** Handschrift (eine oder mehrere Seiten). Allein in einer Notiz = Handschrift-Notiz; im Text = eingebetteter Block. */
export const InkNode = Node.create({
  name: 'ink',
  group: 'block',
  content: 'inkPage+',
  atom: true,
  selectable: true,
  draggable: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-ink]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-ink': '', class: 'ink-hidden-doc' }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(InkView);
  },

  addCommands() {
    return {
      insertInk:
        () =>
        ({ commands, dispatch }) => {
          openNextOnMount = !!dispatch;
          const ok = commands.insertContent(inkToJSON({ pages: [newPage()] }));
          if (!ok) openNextOnMount = false;
          return ok;
        },
    };
  },

  addProseMirrorPlugins() {
    // In der Handschrift-Notiz läuft der Editor versteckt, beim eingebetteten Block liegt er unter dem Vollfenster: Tasten, Text, Einfügen und Ablegen dürfen die Handschrift nicht verändern
    // (z. B. würde Rücktaste sonst den ganzen Knoten löschen).
    return [
      new Plugin({
        key: new PluginKey('inkHiddenGuard'),
        props: {
          handleKeyDown: (view) => editorBlocked(view),
          handleTextInput: (view) => editorBlocked(view),
          handlePaste: (view) => editorBlocked(view),
          handleDrop: (view) => editorBlocked(view),
        },
      }),
    ];
  },
});

export const inkExtensions = [InkNode, InkPageNode, InkStrokeNode];
