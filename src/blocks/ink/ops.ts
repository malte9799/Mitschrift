/**
 * Änderungen an einer Handschrift – jede Änderung ist genau eine TipTap-Transaktion.
 * Dadurch gibt es Rückgängig/Wiederholen (auch mit Sync), Speichern und Yjs-Abgleich ohne eigenen Code.
 * Alle Editor-Teile schreiben nur über diese Funktionen.
 */
import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { newId, normalizePageAttrs, pageToJSON, strokeFromAttrs, strokeToJSON, type InkDoc, type InkPage, type InkPageAttrs, type InkStroke } from './model';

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

/** Seiten-Eigenschaften ändern (Vorlage, Größe, Ausrichtung, Farbe). `index` -1 = alle Seiten. */
export function setPageAttrs(ref: InkRef, index: number, patch: Partial<InkPageAttrs>, opts?: OpOptions) {
  return dispatch(
    ref,
    (tr, node, pos) => {
      for (let i = 0; i < node.childCount; i++) {
        if (index !== -1 && i !== index) continue;
        const child = node.child(i);
        tr.setNodeMarkup(pagePos(node, pos, i), undefined, { ...child.attrs, ...normalizePageAttrs({ ...child.attrs, ...patch }) });
      }
      return true;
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

/** Neue leere Seite nach `after` (übernimmt Vorlage, Größe, Farbe der Seite davor). */
export function addPageAfter(ref: InkRef, after: number) {
  const doc = readInk(ref);
  const prev = doc?.pages[Math.max(0, Math.min(after, (doc?.pages.length ?? 1) - 1))];
  // Hintergrundbild (z. B. PDF-Seite) nicht übernehmen – neue Seite ist leer, aber gleich groß.
  const attrs = { ...(prev ?? normalizePageAttrs(undefined)), bg: '' };
  const { template, size, orientation, color, w, h, bg } = attrs;
  return insertPages(ref, after + 1, [{ id: newId(), template, size, orientation, color, w, h, bg, strokes: [] }]);
}

export function duplicatePage(ref: InkRef, index: number) {
  const page = readInk(ref)?.pages[index];
  if (!page) return false;
  return insertPages(ref, index + 1, [{ ...page, id: newId(), strokes: page.strokes.map((s) => ({ ...s, id: newId() })) }]);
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

/** Seite von `from` nach `to` verschieben (Zielindex nach dem Entfernen). */
export function movePage(ref: InkRef, from: number, to: number) {
  return dispatch(ref, (tr, node, pos) => {
    if (from === to || from < 0 || from >= node.childCount) return false;
    const child = node.child(from);
    const start = pagePos(node, pos, from);
    tr.delete(start, start + child.nodeSize);
    const after = tr.doc.nodeAt(pos)!;
    const target = Math.max(0, Math.min(to, after.childCount));
    tr.insert(pagePos(after, pos, target), child);
    return true;
  });
}
