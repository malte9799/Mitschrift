/**
 * Änderungen an einer Handschrift – jede Änderung ist genau eine TipTap-Transaktion.
 * Dadurch gibt es Rückgängig/Wiederholen (auch mit Sync), Speichern und Yjs-Abgleich ohne eigenen Code.
 * Alle Editor-Teile schreiben nur über diese Funktionen.
 */
import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { ownUndoStep } from '@/blocks/workspace/history';
import { newId, pageDims, strokeBounds, transformStroke, normalizePageAttrs, pageToJSON, strokeFromAttrs, strokeToJSON, type InkDoc, type InkPage, type InkPageAttrs, type InkStroke } from './model';

export interface InkRef {
  editor: Editor;
  getPos: () => number | undefined;
}

export interface OpOptions {
  /** `false`: kein eigener Rückgängig-Schritt. */
  history?: boolean;
}

/* ---------------------------------------------------------------- Lesen */

const strokeCache = new WeakMap<PMNode, InkStroke>();
function strokeOf(n: PMNode): InkStroke {
  let s = strokeCache.get(n);
  if (!s) {
    s = strokeFromAttrs(n.attrs);
    strokeCache.set(n, s);
  }
  return s;
}

const pageCache = new WeakMap<PMNode, InkPage>();
function pageOf(n: PMNode): InkPage {
  let p = pageCache.get(n);
  if (!p) {
    const strokes: InkStroke[] = [];
    n.forEach((c) => strokes.push(strokeOf(c)));
    p = { id: (n.attrs.id as string) || '', ...normalizePageAttrs(n.attrs), strokes };
    pageCache.set(n, p);
  }
  return p;
}

const docCache = new WeakMap<PMNode, InkDoc>();
/** Handschrift aus einem `ink`-Knoten. Unveränderte Seiten/Striche behalten ihre Identität (React.memo, Path2D-Cache). */
export function inkOfNode(node: PMNode): InkDoc {
  let d = docCache.get(node);
  if (!d) {
    const pages: InkPage[] = [];
    node.forEach((c) => pages.push(pageOf(c)));
    d = { pages };
    docCache.set(node, d);
  }
  return d;
}

function nodeOf(ref: InkRef): { node: PMNode; pos: number } | null {
  if (ref.editor.isDestroyed) return null;
  const pos = ref.getPos();
  if (pos === undefined) return null;
  const node = ref.editor.state.doc.nodeAt(pos);
  return node?.type.name === 'ink' ? { node, pos } : null;
}

export function readInk(ref: InkRef): InkDoc | null {
  const at = nodeOf(ref);
  return at ? inkOfNode(at.node) : null;
}

/** Aktuelle Handschrift, folgt jeder Änderung (eigene, Rückgängig, Sync). */
export function useInk(ref: InkRef): InkDoc | null {
  const [doc, setDoc] = useState(() => readInk(ref));
  useEffect(() => {
    const update = () => setDoc(readInk(ref));
    update();
    ref.editor.on('transaction', update);
    return () => {
      ref.editor.off('transaction', update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Editor-Wechsel zählt
  }, [ref.editor]);
  return doc;
}

export function firstInkPos(editor: Editor): number | undefined {
  if (editor.isDestroyed) return undefined;
  let found: number | undefined;
  editor.state.doc.forEach((n, offset) => {
    if (found === undefined && n.type.name === 'ink') found = offset;
  });
  return found;
}

/** InkRef für eine Handschrift-Notiz (Position wird bei jedem Zugriff neu gesucht). */
export function noteInkRef(editor: Editor): InkRef {
  return { editor, getPos: () => firstInkPos(editor) };
}

/* ---------------------------------------------------------------- Schreiben */

function pagePos(node: PMNode, pos: number, index: number): number {
  let p = pos + 1;
  for (let i = 0; i < index; i++) p += node.child(i).nodeSize;
  return p;
}

function dispatch(ref: InkRef, build: (tr: Editor['state']['tr'], node: PMNode, pos: number) => boolean, opts: OpOptions = {}) {
  const at = nodeOf(ref);
  if (!at || !ref.editor.isEditable) return false;
  const { tr } = ref.editor.state;
  if (!build(tr, at.node, at.pos)) return false;
  if (opts.history === false) tr.setMeta('addToHistory', false);
  else ownUndoStep(ref.editor, tr);
  ref.editor.view.dispatch(tr);
  return true;
}

function strokeNode(editor: Editor, s: InkStroke): PMNode {
  return editor.schema.nodeFromJSON(strokeToJSON(s));
}

/** Striche ans Ende einer Seite anhängen (ein Rückgängig-Schritt). */
export function addStrokes(ref: InkRef, pageIndex: number, strokes: InkStroke[], opts?: OpOptions) {
  if (!strokes.length) return false;
  return dispatch(
    ref,
    (tr, node, pos) => {
      if (pageIndex < 0 || pageIndex >= node.childCount) return false;
      const page = node.child(pageIndex);
      const at = pagePos(node, pos, pageIndex) + page.nodeSize - 1;
      tr.insert(at, strokes.map((s) => strokeNode(ref.editor, s)));
      return true;
    },
    opts,
  );
}

/**
 * Striche einer Seite ersetzen/entfernen: `replace` bildet ID → neue Fassung(en) ab,
 * leeres Array = löschen. Ein Rückgängig-Schritt (Radieren, Lasso-Verschieben, Umfärben).
 */
export function replaceStrokes(ref: InkRef, pageIndex: number, replace: Map<string, InkStroke[]>, opts?: OpOptions) {
  if (!replace.size) return false;
  return dispatch(
    ref,
    (tr, node, pos) => {
      if (pageIndex < 0 || pageIndex >= node.childCount) return false;
      const page = node.child(pageIndex);
      const start = pagePos(node, pos, pageIndex) + 1;
      // Von hinten nach vorn ersetzen, damit Positionen davor gültig bleiben.
      const hits: { from: number; to: number; next: InkStroke[] }[] = [];
      let p = start;
      page.forEach((c) => {
        const next = replace.get(c.attrs.id as string);
        if (next) hits.push({ from: p, to: p + c.nodeSize, next });
        p += c.nodeSize;
      });
      if (!hits.length) return false;
      for (let i = hits.length - 1; i >= 0; i--) {
        const h = hits[i];
        tr.replaceWith(h.from, h.to, h.next.map((s) => strokeNode(ref.editor, s)));
      }
      return true;
    },
    opts,
  );
}

export function deleteStrokes(ref: InkRef, pageIndex: number, ids: string[], opts?: OpOptions) {
  return replaceStrokes(ref, pageIndex, new Map(ids.map((id) => [id, []])), opts);
}

/**
 * Neue Eigenschaften einer Seite. Ein Hintergrundbild (PDF-Seite) legt die Größe fest – sonst würde es verzerrt und die
 * Tinte passte nicht mehr dazu. Eigene Formate tauschen beim Drehen Breite und Höhe.
 */
export function patchPage(page: InkPage, patch: Partial<InkPageAttrs>): InkPage {
  const { size, orientation, ...rest } = patch;
  const next: InkPageAttrs = { ...page, ...rest };
  if (!next.bg) {
    if (size && size !== page.size) Object.assign(next, { size, w: patch.w ?? 0, h: patch.h ?? 0 });
    if (orientation && orientation !== page.orientation) {
      next.orientation = orientation;
      if (next.size === 'custom') [next.w, next.h] = [next.h, next.w];
    }
  }
  // Wird die Seite kleiner, rückt die Tinte mit, statt unsichtbar außerhalb zu liegen.
  const dims = pageDims(next);
  let strokes = page.strokes;
  if (strokes.length && (dims.w < pageDims(page).w || dims.h < pageDims(page).h)) {
    const boxes = strokes.map(strokeBounds);
    const k = Math.min(1, dims.w / Math.max(...boxes.map((b) => b.x + b.w)), dims.h / Math.max(...boxes.map((b) => b.y + b.h)));
    if (k < 1) strokes = strokes.map((s) => transformStroke(s, { dx: 0, dy: 0, sx: k, sy: k }));
  }
  return { id: page.id, ...normalizePageAttrs(next), strokes };
}

/** Seiten-Eigenschaften ändern (Vorlage, Größe, Ausrichtung, Farbe). `index` -1 = alle Seiten. */
export function setPageAttrs(ref: InkRef, index: number, patch: Partial<InkPageAttrs>, opts?: OpOptions) {
  return dispatch(
    ref,
    (tr, node, pos) => {
      for (let i = 0; i < node.childCount; i++) {
        if (index !== -1 && i !== index) continue;
        const child = node.child(i);
        const page = pageOf(child);
        const next = patchPage(page, patch);
        const at = tr.mapping.map(pagePos(node, pos, i));
        tr.setNodeMarkup(at, undefined, { ...child.attrs, ...normalizePageAttrs({ ...next }) });
        if (next.strokes !== page.strokes) tr.replaceWith(at + 1, at + child.nodeSize - 1, next.strokes.map((s) => strokeNode(ref.editor, s)));
      }
      return tr.docChanged;
    },
    opts,
  );
}

/** Seiten an Stelle `at` einfügen. */
export function insertPages(ref: InkRef, at: number, pages: InkPage[]) {
  return dispatch(ref, (tr, node, pos) => {
    const i = Math.max(0, Math.min(at, node.childCount));
    tr.insert(pagePos(node, pos, i), pages.map((p) => ref.editor.schema.nodeFromJSON(pageToJSON(p))));
    return true;
  });
}

/** Neue leere Seite nach `after` (übernimmt Vorlage, Größe, Farbe der Seite davor, außer `patch`). Gibt ihre ID zurück. */
export function addPageAfter(ref: InkRef, after: number, patch: Partial<InkPageAttrs> = {}): string | null {
  const doc = readInk(ref);
  const prev = doc?.pages[Math.max(0, Math.min(after, (doc?.pages.length ?? 1) - 1))];
  // Hintergrundbild (z. B. PDF-Seite) nicht übernehmen – neue Seite ist leer, aber gleich groß.
  const attrs = { ...(prev ?? normalizePageAttrs(undefined)), ...patch, bg: '' };
  const { template, size, orientation, color, w, h, bg } = attrs;
  const id = newId();
  return insertPages(ref, after + 1, [{ id, template, size, orientation, color, w, h, bg, strokes: [] }]) ? id : null;
}

/** Dupliziert Seiten hinter die letzte davon und gibt die IDs der Kopien zurück. */
export function duplicatePages(ref: InkRef, indices: number[]): string[] {
  const doc = readInk(ref);
  const pages = indices.flatMap((i) => doc?.pages[i] ?? []);
  if (!pages.length) return [];
  const copies = pages.map((p) => ({ ...p, id: newId(), strokes: p.strokes.map((s) => ({ ...s, id: newId() })) }));
  return insertPages(ref, Math.max(...indices) + 1, copies) ? copies.map((c) => c.id) : [];
}

/** Seiten löschen. Die letzte Seite bleibt immer (wird stattdessen geleert). */
export function deletePages(ref: InkRef, indices: number[]) {
  return dispatch(ref, (tr, node, pos) => {
    const set = new Set(indices.filter((i) => i >= 0 && i < node.childCount));
    if (!set.size) return false;
    if (set.size >= node.childCount) {
      // Alles löschen → eine leere Seite mit den Eigenschaften der ersten behalten.
      const first = node.child(0);
      const keep = ref.editor.schema.nodeFromJSON(pageToJSON({ id: newId(), ...normalizePageAttrs(first.attrs), strokes: [] }));
      tr.replaceWith(pos + 1, pos + node.nodeSize - 1, keep);
      return true;
    }
    for (let i = node.childCount - 1; i >= 0; i--) {
      if (!set.has(i)) continue;
      const from = pagePos(node, pos, i);
      tr.delete(from, from + node.child(i).nodeSize);
    }
    return true;
  });
}

/**
 * Verschiebt Seiten (in ihrer Reihenfolge) vor die Seite, die vorher Index `to` hatte (`to` = Anzahl → ans Ende) –
 * gleiche Bedeutung wie `moveSlides` bei Präsentationen.
 */
export function movePages(ref: InkRef, indices: number[], to: number) {
  return dispatch(ref, (tr, node, pos) => {
    const sel = [...new Set(indices)].filter((i) => i >= 0 && i < node.childCount).sort((a, b) => a - b);
    if (!sel.length) return false;
    const children: PMNode[] = [];
    node.forEach((c) => children.push(c));
    const rest = children.filter((_, i) => !sel.includes(i));
    const at = to - sel.filter((i) => i < to).length;
    const next = [...rest.slice(0, at), ...sel.map((i) => children[i]), ...rest.slice(at)];
    if (next.every((c, i) => c === children[i])) return false;
    tr.replaceWith(pos + 1, pos + node.nodeSize - 1, next);
    return true;
  });
}
