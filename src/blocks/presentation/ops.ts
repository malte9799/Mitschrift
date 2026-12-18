/**
 * Änderungen an einer Präsentation – jede Änderung ist genau eine TipTap-Transaktion.
 * Dadurch gibt es Rückgängig/Wiederholen (auch mit Sync), Speichern und Yjs-Abgleich ohne eigenen Code.
 *
 * Alle Editor-Teile (Folienleiste, Arbeitsfläche, Informationen) schreiben nur über diese Funktionen.
 */
import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { normalizeSlide, type Deck, type DeckAttrs, type Slide, type SlideData, type SlideElement } from './model';

/** Wo die Präsentation im Dokument steht. `getPos` liefert die Position des `presentation`-Knotens. */
export interface DeckRef {
  editor: Editor;
  getPos: () => number | undefined;
}

function nodeOf(ref: DeckRef): { node: PMNode; pos: number } | null {
  if (ref.editor.isDestroyed) return null;
  const pos = ref.getPos();
  if (pos === undefined) return null;
  const node = ref.editor.state.doc.nodeAt(pos);
  return node?.type.name === 'presentation' ? { node, pos } : null;
}

/** Position einer Folie (Index) im Dokument. */
function slidePos(node: PMNode, pos: number, index: number): number {
  let p = pos + 1;
  for (let i = 0; i < index; i++) p += node.child(i).nodeSize;
  return p;
}

// Folien-Objekte je ProseMirror-Knoten zwischenspeichern: unveränderte Folien behalten ihre Identität (React.memo).
const slideCache = new WeakMap<PMNode, Slide>();
function slideOf(n: PMNode): Slide {
  let s = slideCache.get(n);
  if (!s) {
    s = { id: (n.attrs.id as string) || '', data: normalizeSlide(n.attrs.data as SlideData) };
    slideCache.set(n, s);
  }
  return s;
}
const deckCache = new WeakMap<PMNode, Deck>();

/** Präsentation aus einem `presentation`-Knoten. */
export function deckOfNode(node: PMNode): Deck {
  let d = deckCache.get(node);
  if (!d) {
    const slides: Slide[] = [];
    node.forEach((c) => slides.push(slideOf(c)));
    d = { theme: node.attrs.theme, aspect: node.attrs.aspect === '4:3' ? '4:3' : '16:9', slides };
    deckCache.set(node, d);
  }
  return d;
}

export function readDeck(ref: DeckRef): Deck | null {
  const at = nodeOf(ref);
  return at ? deckOfNode(at.node) : null;
}

export interface OpOptions {
  /** `false`: kein eigener Rückgängig-Schritt (z. B. Zwischenstände). */
  history?: boolean;
}

function dispatch(ref: DeckRef, build: (tr: Editor['state']['tr'], node: PMNode, pos: number) => boolean, opts: OpOptions = {}) {
  const at = nodeOf(ref);
  if (!at || !ref.editor.isEditable) return false;
  const { tr } = ref.editor.state;
  if (!build(tr, at.node, at.pos)) return false;
  if (opts.history === false) tr.setMeta('addToHistory', false);
  ref.editor.view.dispatch(tr);
  return true;
}

export function setDeckAttrs(ref: DeckRef, patch: Partial<DeckAttrs>, opts?: OpOptions) {
  return dispatch(
    ref,
    (tr, node, pos) => {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch });
      return true;
    },
    opts,
  );
}

/** Ändert die Daten einer Folie. `fn` bekommt eine Kopie und gibt die neue Fassung zurück. */
export function updateSlide(ref: DeckRef, index: number, fn: (data: SlideData) => SlideData, opts?: OpOptions) {
  return dispatch(
    ref,
    (tr, node, pos) => {
      if (index < 0 || index >= node.childCount) return false;
      const child = node.child(index);
      const next = fn(structuredClone(normalizeSlide(child.attrs.data as SlideData)));
      tr.setNodeMarkup(slidePos(node, pos, index), undefined, { ...child.attrs, data: next });
      return true;
    },
    opts,
  );
}

/** Ändert Elemente einer Folie anhand ihrer IDs (Patch wird flach übernommen). */
export function updateElements(ref: DeckRef, index: number, ids: string[], patch: (el: SlideElement) => Partial<SlideElement>, opts?: OpOptions) {
  const set = new Set(ids);
  return updateSlide(ref, index, (d) => ({ ...d, elements: d.elements.map((el) => (set.has(el.id) ? ({ ...el, ...patch(el) } as SlideElement) : el)) }), opts);
}

export function addElements(ref: DeckRef, index: number, els: SlideElement[]) {
  return updateSlide(ref, index, (d) => ({ ...d, elements: [...d.elements, ...els] }));
}

export function deleteElements(ref: DeckRef, index: number, ids: string[]) {
  const set = new Set(ids);
  return updateSlide(ref, index, (d) => ({ ...d, elements: d.elements.filter((el) => !set.has(el.id)) }));
}

/** Ebenen: Elemente vor/zurück (ein Schritt) oder ganz nach vorn/hinten. */
export function reorderElements(ref: DeckRef, index: number, ids: string[], where: 'forward' | 'backward' | 'front' | 'back') {
  const set = new Set(ids);
  return updateSlide(ref, index, (d) => {
    const els = [...d.elements];
    if (where === 'front') return { ...d, elements: [...els.filter((e) => !set.has(e.id)), ...els.filter((e) => set.has(e.id))] };
    if (where === 'back') return { ...d, elements: [...els.filter((e) => set.has(e.id)), ...els.filter((e) => !set.has(e.id))] };
    if (where === 'forward') {
      for (let i = els.length - 2; i >= 0; i--) if (set.has(els[i].id) && !set.has(els[i + 1].id)) [els[i], els[i + 1]] = [els[i + 1], els[i]];
    } else {
      for (let i = 1; i < els.length; i++) if (set.has(els[i].id) && !set.has(els[i - 1].id)) [els[i], els[i - 1]] = [els[i - 1], els[i]];
    }
    return { ...d, elements: els };
  });
}

/** Fügt Folien vor Index `at` ein (`at` = Anzahl → ans Ende). */
export function insertSlides(ref: DeckRef, at: number, slides: Slide[]) {
  return dispatch(ref, (tr, node, pos) => {
    const schema = ref.editor.schema;
    const i = Math.max(0, Math.min(at, node.childCount));
    const nodes = slides.map((s) => schema.nodes.presentationSlide.create({ id: s.id, data: s.data }));
    tr.insert(slidePos(node, pos, i), nodes);
    return true;
  });
}

/** Löscht Folien. Die letzte Folie bleibt immer stehen. */
export function deleteSlides(ref: DeckRef, indices: number[]) {
  return dispatch(ref, (tr, node, pos) => {
    const del = [...new Set(indices)].filter((i) => i >= 0 && i < node.childCount).sort((a, b) => b - a);
    if (!del.length || del.length >= node.childCount) return false;
    for (const i of del) {
      const from = slidePos(node, pos, i);
      tr.delete(from, from + node.child(i).nodeSize);
    }
    return true;
  });
}

/**
 * Verschiebt Folien (in ihrer Reihenfolge) so, dass sie vor der Folie stehen, die vorher Index `to` hatte
 * (`to` = Anzahl → ans Ende).
 */
export function moveSlides(ref: DeckRef, indices: number[], to: number) {
  return dispatch(ref, (tr, node, pos) => {
    const sel = [...new Set(indices)].filter((i) => i >= 0 && i < node.childCount).sort((a, b) => a - b);
    if (!sel.length) return false;
    const children: PMNode[] = [];
    node.forEach((c) => children.push(c));
    const moving = sel.map((i) => children[i]);
    const rest = children.filter((_, i) => !sel.includes(i));
    const insertAt = to - sel.filter((i) => i < to).length;
    const next = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)];
    if (next.every((c, i) => c === children[i])) return false;
    tr.replaceWith(pos + 1, pos + node.nodeSize - 1, next);
    return true;
  });
}

/** Aktuelle Präsentation, folgt jeder Änderung (eigene, Rückgängig, Sync). */
export function useDeck(ref: DeckRef): Deck | null {
  const [deck, setDeck] = useState(() => readDeck(ref));
  useEffect(() => {
    const update = () => setDeck(readDeck(ref));
    update();
    ref.editor.on('transaction', update);
    return () => {
      ref.editor.off('transaction', update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getPos ist je Knoten stabil genug; Editor-Wechsel zählt
  }, [ref.editor]);
  return deck;
}

/** Position des ersten `presentation`-Knotens auf oberster Ebene (Präsentationsnotiz). */
export function firstPresentationPos(editor: Editor): number | undefined {
  if (editor.isDestroyed) return undefined;
  let found: number | undefined;
  editor.state.doc.forEach((n, offset) => {
    if (found === undefined && n.type.name === 'presentation') found = offset;
  });
  return found;
}

/** DeckRef für eine Präsentationsnotiz (die Position wird bei jedem Zugriff neu gesucht). */
export function noteDeckRef(editor: Editor): DeckRef {
  return { editor, getPos: () => firstPresentationPos(editor) };
}
