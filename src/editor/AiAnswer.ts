import { Extension } from '@tiptap/core';

/** ⌥⌘↩ beantwortet die Frage an der Schreibmarke (nur in der App; die KI-Teile werden erst dann geladen). */
export const AiAnswer = Extension.create({
  name: 'aiAnswer',
  addKeyboardShortcuts() {
    return {
      'Mod-Alt-Enter': () => {
        void import('@/connectors/answer').then((m) => m.answerAtCursor(this.editor));
        return true;
      },
    };
  },
});
