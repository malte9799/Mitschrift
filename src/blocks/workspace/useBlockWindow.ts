import { useEffect } from 'react';
import type { Editor } from '@tiptap/core';

/**
 * Vollfenster eines eingebetteten Editors (Präsentation, Handschrift) aus einer Textnotiz:
 * Der Notiz-Editor gibt den Fokus ab (sonst löscht Rücktaste dort den Block), die Arbeitsfläche bekommt ihn, Esc schließt.
 * `paused`: solange darüber etwas anderes liegt, das Esc selbst behandelt (Vorführen).
 */
export function useBlockWindow(editor: Editor, open: boolean, close: () => void, paused = false) {
  useEffect(() => {
    if (!open && !paused) return;
    (editor.view.dom as HTMLElement).blur();
    // Auch Knöpfe im Block liegen im Notiz-Editor: deren Fokus ließe Esc dort enden.
    const active = document.activeElement as HTMLElement | null;
    if (active && editor.view.dom.contains(active)) active.blur();
    if (open && !paused) requestAnimationFrame(() => document.querySelector<HTMLElement>('.ws-window .ws-root')?.focus({ preventScroll: true }));
  }, [open, paused, editor]);

  useEffect(() => {
    if (!open || paused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `close` setzt nur Zustand
  }, [open, paused]);
}

/**
 * Gehören Tasten, Eingaben, Einfügen und Ablegen gerade nicht dem Text-Editor? Er läuft unsichtbar (Präsentations- und
 * Handschrift-Notiz) oder liegt unter einem Vollfenster. Sonst könnte z. B. Rücktaste den ganzen Block löschen.
 */
export const editorBlocked = (view: { dom: Element }) => !!view.dom.closest('[hidden]') || !!document.querySelector('.ws-window');
