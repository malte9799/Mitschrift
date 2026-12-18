import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { DEFAULT_PAGE } from './model';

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
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-ink-page]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-ink-page': '' }), 0];
  },
});

/** Handschrift (eine oder mehrere Seiten). Nur als ganze Notiz gedacht. */
export const InkNode = Node.create({
  name: 'ink',
  group: 'block',
  content: 'inkPage+',
  atom: true,
  selectable: true,
  draggable: false,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-ink]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-ink': '', class: 'ink-hidden-doc' }), 0];
  },

  addProseMirrorPlugins() {
    // Der Editor läuft versteckt: Tasten, Text, Einfügen und Ablegen dürfen die Handschrift nicht verändern
    // (z. B. würde Rücktaste sonst den ganzen Knoten löschen).
    const hidden = (view: { dom: HTMLElement }) => !!view.dom.closest('[hidden]');
    return [
      new Plugin({
        key: new PluginKey('inkHiddenGuard'),
        props: {
          handleKeyDown: (view) => hidden(view),
          handleTextInput: (view) => hidden(view),
          handlePaste: (view) => hidden(view),
          handleDrop: (view) => hidden(view),
        },
      }),
    ];
  },
});

export const inkExtensions = [InkNode, InkPageNode, InkStrokeNode];
