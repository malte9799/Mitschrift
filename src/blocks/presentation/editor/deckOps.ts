/** Sammel-Änderungen über mehrere Folien in EINER Transaktion (ein Rückgängig-Schritt). */
import type { Node as PMNode } from '@tiptap/pm/model';
import { normalizeSlide, slideWidth, type Aspect, type SlideData } from '../model';
import type { DeckRef } from '../ops';

function target(ref: DeckRef): { node: PMNode; pos: number } | null {
  if (ref.editor.isDestroyed || !ref.editor.isEditable) return null;
  const pos = ref.getPos();
  if (pos === undefined) return null;
  const node = ref.editor.state.doc.nodeAt(pos);
  return node?.type.name === 'presentation' ? { node, pos } : null;
}

/** Wendet `fn` auf alle Folien an (setNodeMarkup ändert keine Größen, die Positionen bleiben gültig). */
export function updateAllSlides(ref: DeckRef, fn: (d: SlideData) => SlideData, deckPatch?: Record<string, unknown>): boolean {
  const at = target(ref);
  if (!at) return false;
  const { tr } = ref.editor.state;
  let p = at.pos + 1;
  at.node.forEach((child) => {
    const next = fn(structuredClone(normalizeSlide(child.attrs.data as SlideData)));
    tr.setNodeMarkup(p, undefined, { ...child.attrs, data: next });
    p += child.nodeSize;
  });
  if (deckPatch) tr.setNodeMarkup(at.pos, undefined, { ...at.node.attrs, ...deckPatch });
  ref.editor.view.dispatch(tr);
  return true;
}

/** Seitenverhältnis wechseln und alle Elemente waagrecht mitskalieren. */
export function changeAspect(ref: DeckRef, from: Aspect, to: Aspect): boolean {
  if (from === to) return false;
  const k = slideWidth(to) / slideWidth(from);
  return updateAllSlides(
    ref,
    (d) => ({ ...d, elements: d.elements.map((e) => ({ ...e, x: Math.round(e.x * k), w: Math.round(e.w * k) })) }),
    { aspect: to },
  );
}

/** Wendet `fn` auf bestimmte Folien (Indizes) an – eine Transaktion. */
export function updateSlidesAt(ref: DeckRef, indices: number[], fn: (d: SlideData) => SlideData): boolean {
  const at = target(ref);
  if (!at) return false;
  const set = new Set(indices);
  const { tr } = ref.editor.state;
  let p = at.pos + 1;
  let i = 0;
  at.node.forEach((child) => {
    if (set.has(i)) tr.setNodeMarkup(p, undefined, { ...child.attrs, data: fn(structuredClone(normalizeSlide(child.attrs.data as SlideData))) });
    p += child.nodeSize;
    i++;
  });
  ref.editor.view.dispatch(tr);
  return true;
}
