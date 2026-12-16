import type { Editor } from '@tiptap/react';
import { blockTypes, type BlockTypeId } from './blockTypes';
import { formatChain } from './BlockSelection';
import { highlightOf, toggleHighlight } from './highlight';
import { CTX_SEP, type CtxEntry, type CtxItem } from '@/ui/contextMenu';

/**
 * Format-Einträge für Menüleiste und Kontextmenü – eine Quelle, damit beide gleich heißen und dasselbe tun.
 * Ohne Editor (`null`) sind alle Einträge ausgegraut.
 */

export const menuLabels: Partial<Record<BlockTypeId, string>> = {
  heading1: 'Überschrift 1',
  heading2: 'Überschrift 2',
  heading3: 'Überschrift 3',
};

/** Vom Editor selbst behandelte Kürzel, hier nur zur Anzeige. */
export const blockShortcuts: Partial<Record<BlockTypeId, string>> = {
  heading1: '⌥⌘1',
  heading2: '⌥⌘2',
  heading3: '⌥⌘3',
  paragraph: '⌥⌘0',
  quote: '⇧⌘B',
  bulletList: '⇧⌘8',
  numberedList: '⇧⌘7',
  taskList: '⇧⌘9',
};

export function blockEntry(ed: Editor | null, id: BlockTypeId, checked?: boolean): CtxItem {
  const def = blockTypes.find((b) => b.id === id)!;
  return { label: menuLabels[id] ?? def.label, shortcut: blockShortcuts[id], checked, disabled: !ed, action: () => ed && def.run(ed) };
}

const mark = (ed: Editor | null, label: string, name: string, shortcut: string, run: (e: Editor) => void): CtxItem => ({
  label,
  shortcut,
  checked: !!ed?.isActive(name),
  disabled: !ed,
  action: () => ed && run(ed),
});

const align = (ed: Editor | null, label: string, value: string, shortcut?: string): CtxItem => ({
  label,
  shortcut,
  checked: !!ed?.isActive({ textAlign: value }),
  disabled: !ed,
  action: () => ed && formatChain(ed).setTextAlign(value).run(),
});

export function markEntries(ed: Editor | null): CtxItem[] {
  return [
    mark(ed, 'Fett', 'bold', '⌘B', (e) => formatChain(e).toggleBold().run()),
    mark(ed, 'Kursiv', 'italic', '⌘I', (e) => formatChain(e).toggleItalic().run()),
    mark(ed, 'Unterstrichen', 'underline', '⌘U', (e) => formatChain(e).toggleUnderline().run()),
    mark(ed, 'Durchgestrichen', 'strike', '⇧⌘S', (e) => formatChain(e).toggleStrike().run()),
    mark(ed, 'Inline-Code', 'code', '⌘E', (e) => formatChain(e).toggleCode().run()),
    { label: 'Markieren', shortcut: '⇧⌘H', checked: !!ed && !!highlightOf(ed), disabled: !ed, action: () => ed && toggleHighlight(ed) },
    mark(ed, 'Als Lücke markieren', 'cloze', '⇧⌘L', (e) => formatChain(e).toggleCloze().run()),
  ];
}

export function textStyleEntries(ed: Editor | null): CtxEntry[] {
  return [
    blockEntry(ed, 'heading1', !!ed?.isActive('heading', { level: 1 })),
    blockEntry(ed, 'heading2', !!ed?.isActive('heading', { level: 2 })),
    blockEntry(ed, 'heading3', !!ed?.isActive('heading', { level: 3 })),
    CTX_SEP,
    blockEntry(ed, 'paragraph', !!ed?.isActive('paragraph', { variant: null })),
    blockEntry(ed, 'strong', !!ed?.isActive('paragraph', { variant: 'strong' })),
    blockEntry(ed, 'caption', !!ed?.isActive('paragraph', { variant: 'caption' })),
    CTX_SEP,
    blockEntry(ed, 'quote', !!ed?.isActive('blockquote')),
  ];
}

export function listEntries(ed: Editor | null): CtxEntry[] {
  return [
    blockEntry(ed, 'bulletList', !!ed?.isActive('bulletList')),
    blockEntry(ed, 'numberedList', !!ed?.isActive('orderedList')),
    blockEntry(ed, 'taskList', !!ed?.isActive('taskList')),
  ];
}

export function alignEntries(ed: Editor | null): CtxEntry[] {
  return [
    align(ed, 'Linksbündig', 'left'),
    align(ed, 'Zentriert', 'center', '⇧⌘E'),
    align(ed, 'Rechtsbündig', 'right', '⇧⌘R'),
    align(ed, 'Blocksatz', 'justify', '⇧⌘J'),
  ];
}

export function clearFormatEntry(ed: Editor | null): CtxItem {
  return { label: 'Formatierung entfernen', disabled: !ed, action: () => ed?.chain().focus().unsetAllMarks().clearNodes().run() };
}
