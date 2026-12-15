import type { Editor } from '@tiptap/react';
import { alertDialog } from './Dialog';
import { formatShortcut } from './shortcut';

/**
 * „Einsetzen“ aus einem Menü (Menüleiste, Kontextmenü im Web): liest die Zwischenablage über die
 * Clipboard-API – im Editor als HTML (Formatierung bleibt), in Eingabefeldern als Text.
 */
export async function pasteInto(editor: Editor | null) {
  try {
    if (editor?.view.hasFocus()) {
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes('text/html')) {
          editor.view.pasteHTML(await (await item.getType('text/html')).text());
          return;
        }
      }
      editor.view.pasteText(await navigator.clipboard.readText());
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
