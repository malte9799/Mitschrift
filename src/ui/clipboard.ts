import type { Editor } from '@tiptap/react';
import { pasteMarkdown } from '@/editor/MarkdownClipboard';
import { alertDialog } from './Dialog';
import { formatShortcut } from './shortcut';

/**
 * „Einsetzen“ aus einem Menü (Menüleiste, Kontextmenü im Web): liest die Zwischenablage über die
 * Clipboard-API – im Editor wie ⌘V (HTML oder Markdown), in Eingabefeldern als Text.
 */
export async function pasteInto(editor: Editor | null) {
  try {
    if (editor?.view.hasFocus()) {
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes('text/html')) {
          const html = await (await item.getType('text/html')).text();
          const text = item.types.includes('text/plain') ? await (await item.getType('text/plain')).text() : '';
          if (!pasteMarkdown(editor.view, text, html)) editor.view.pasteHTML(html);
          return;
        }
      }
      const text = await navigator.clipboard.readText();
      if (!pasteMarkdown(editor.view, text, '')) editor.view.pasteText(text);
      return;
    }
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      document.execCommand('insertText', false, await navigator.clipboard.readText());
    }
  } catch {
    void alertDialog(`Der Browser erlaubt das Einsetzen über das Menü nicht. Bitte ${formatShortcut('⌘V')} verwenden.`);
  }
}
