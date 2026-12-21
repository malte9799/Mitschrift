/**
 * Selbst gezeichneter Text-Cursor: überall so hoch wie die Schrift. Der Browser zieht ihn sonst neben Kästen und
 * Formeln über die ganze Zeilenhöhe. Nur mit Maus/Trackpad – auf Touch bleibt der Cursor des Systems.
 */
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { pixelScale } from '@/app/docZoom';
import { getPrefs, subscribePrefs } from '@/app/prefs';
import { blinkCaret } from './caretBlink';

function caretView(view: EditorView) {
  const caret = document.createElement('div');
  caret.className = 'c-caret';
  caret.setAttribute('aria-hidden', 'true');
  let frame = 0;
  let blink = blinkCaret(caret, getPrefs());
  const unsubscribe = subscribePrefs(() => {
    blink.stop();
    blink = blinkCaret(caret, getPrefs());
  });

  /** Wo steht der Cursor (Fensterkoordinaten)? `null`: hier gibt es keinen zu zeichnen. */
  function measure() {
    const { selection } = view.state;
    if (!view.editable || !view.hasFocus() || !(selection instanceof TextSelection) || !selection.empty) return null;
    const { $head, head } = selection;
    const { node } = view.domAtPos(head, $head.parentOffset ? -1 : 1);
    const element = node instanceof Element ? node : node.parentElement;
    if (!element) return null;
    // Nur die Schriftgröße – wie hoch der Cursor daraus wird, bestimmt das CSS.
    const size = parseFloat(getComputedStyle(element).fontSize);
    // Neben einer Markierung am Zeilenrand steht ein Platzhalter (siehe markerEdge).
    // Er ist 0 breit, damit kein Text rutscht; der Cursor rückt stattdessen selbst neben den Kasten.
    const spacer = view.dom.querySelector<HTMLElement>('.c-marker-gap');
    const gap = spacer?.getBoundingClientRect();
    const outward = (spacer?.dataset.side === 'start' ? -1 : 1) * (getPrefs().caretWidth / 2 + 1);
    // Die Auswahl des Browsers kennt am Zeilenumbruch die richtige Zeile; an Elementgrenzen liefert sie nichts.
    const native = window.getSelection();
    const range = native?.rangeCount && native.anchorNode?.nodeType === Node.TEXT_NODE ? native.getRangeAt(0).getClientRects()[0] : undefined;
    const rect = gap ?? range ?? view.coordsAtPos(head, $head.parentOffset ? -1 : 1);
    return { x: gap ? gap.left + outward : rect.left, y: (rect.top + rect.bottom) / 2, size };
  }

  function draw() {
    const parent = view.dom.parentElement;
    if (!parent) return;
    if (caret.parentElement !== parent) parent.appendChild(caret);
    const at = measure();
    caret.style.display = at ? '' : 'none';
    if (!at) return;
    const box = (caret.offsetParent ?? document.body) as HTMLElement;
    const origin = box.getBoundingClientRect();
    // Fenster-Maße → Pixel im gezoomten Dokument, sonst rutscht der Cursor bei jedem Zoom außer 100 % weg.
    const scale = pixelScale(box);
    caret.style.transform = `translate(${(at.x - origin.left) / scale}px, ${(at.y - origin.top) / scale}px)`;
    caret.style.setProperty('--caret-font', `${at.size}px`);
  }

  /** Erst im nächsten Bild messen: dann stehen Auswahl und Layout fest. Das Blinken beginnt dabei von vorn. */
  function schedule() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      draw();
      blink.restart();
    });
  }

  const observer = new ResizeObserver(schedule);
  observer.observe(view.dom);
  window.addEventListener('scroll', schedule, true);
  window.addEventListener('resize', schedule);
  document.addEventListener('selectionchange', schedule);
  view.dom.addEventListener('focus', schedule);
  view.dom.addEventListener('blur', schedule);
  view.dom.classList.add('has-own-caret');

  return {
    update: schedule,
    destroy() {
      cancelAnimationFrame(frame);
      unsubscribe();
      blink.stop();
      observer.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('selectionchange', schedule);
      view.dom.removeEventListener('focus', schedule);
      view.dom.removeEventListener('blur', schedule);
      view.dom.classList.remove('has-own-caret');
      caret.remove();
    },
  };
}

export const Caret = Extension.create({
  name: 'ownCaret',
  addProseMirrorPlugins() {
    if (!window.matchMedia('(pointer: fine)').matches) return [];
    return [new Plugin({ key: new PluginKey('ownCaret'), view: caretView })];
  },
});
