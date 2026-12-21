/** Rückgängig für die Arbeitsflächen – mit dem Verlauf von ProseMirror oder, bei eingeschaltetem Sync, dem von Yjs. */
import { useEffect, useReducer, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import { closeHistory, undoDepth } from '@tiptap/pm/history';

interface YUndo {
  undoStack: unknown[];
  stopCapturing: () => void;
}
/** Undo-Verwaltung von Yjs, falls die Notiz gerade abgeglichen wird (über den Schlüssel, damit Yjs nicht ins Hauptpaket kommt). */
function yUndo(editor: Editor): YUndo | null {
  const p = editor.state.plugins.find((x) => (x as unknown as { key: string }).key.startsWith('y-undo$'));
  return (p?.getState(editor.state) as { undoManager?: YUndo } | undefined)?.undoManager ?? null;
}

/**
 * Macht `tr` zu einem eigenen Rückgängig-Schritt. Ohne das fassen beide Verläufe alles zusammen, was innerhalb von
 * 500 ms passiert – beim Schreiben wären mit einem ⌘Z mehrere Striche weg.
 */
export function ownUndoStep(editor: Editor, tr: Transaction) {
  closeHistory(tr);
  yUndo(editor)?.stopCapturing();
}

const steps = (editor: Editor) => (editor.isDestroyed ? 0 : yUndo(editor)?.undoStack.length ?? undoDepth(editor.state));

export interface CanvasHistory {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Rückgängig/Wiederholen einer Arbeitsfläche. `bounded` (Vollfenster aus einer Textnotiz): nur bis zum Öffnen zurück –
 * sonst nähme ⌘Z irgendwann unsichtbar den Text dahinter zurück oder entfernte den Block samt Fenster.
 */
export function useCanvasHistory(editor: Editor, bounded: boolean): CanvasHistory {
  const floor = useRef<number | null>(null);
  if (floor.current === null) floor.current = bounded ? steps(editor) : 0;
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    editor.on('transaction', tick);
    return () => void editor.off('transaction', tick);
  }, [editor]);
  const canUndo = () => !editor.isDestroyed && (!bounded || steps(editor) > floor.current!) && editor.can().undo();
  return {
    undo: () => void (canUndo() && editor.commands.undo()),
    redo: () => void editor.commands.redo(),
    canUndo: canUndo(),
    canRedo: !editor.isDestroyed && editor.can().redo(),
  };
}
