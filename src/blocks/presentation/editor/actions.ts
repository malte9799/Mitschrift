/** Aktionen auf Elementen der aktiven Folie – gemeinsam für Tastatur, Kontextmenü und Informationen. */
import { createTextElement, duplicateElement, newId, richFromText, richText, slideWidth, SLIDE_H, type SlideElement } from '../model';
import { addElements, deleteElements, reorderElements, updateElements } from '../ops';
import { alignGeos, distributeGeos, rotatedBounds, type AlignKind } from './geometry';
import type { PE } from './ui';

/** Eigenes Format der Zwischenablage; als Text steht nur der Inhalt darin (sonst landete Code in anderen Programmen). */
export const SLIDE_MIME = 'application/x-mitschrift-slide-elements';
let clip: { els: SlideElement[]; text: string; slideId: string; pastes: number } | null = null;
export const hasClipboard = () => !!clip;

function parseClip(json: string | undefined): SlideElement[] | null {
  if (!json) return null;
  try {
    const els = JSON.parse(json) as SlideElement[];
    return Array.isArray(els) && els.every((e) => e && typeof e.id === 'string' && typeof e.type === 'string') ? els : null;
  } catch {
    return null;
  }
}
const clipText = (els: SlideElement[]) =>
  els
    .flatMap((e) => ((e.type === 'text' || e.type === 'shape') && e.doc ? [richText(e.doc).trim()] : []))
    .filter(Boolean)
    .join('\n\n') || 'Folienelement';

export function makeActions(pe: PE) {
  const { ref, index, slide, selected, deck } = pe;
  const W = slideWidth(deck.aspect);
  const ids = selected.map((e) => e.id);
  const unlocked = selected.filter((e) => !e.locked);

  const append = (els: SlideElement[]) => {
    if (!els.length) return;
    addElements(ref, index, els);
    pe.setSelection(els.map((e) => e.id));
  };

  const a = {
    hasSelection: selected.length > 0,
    selectAll: () => pe.setSelection(slide.data.elements.map((e) => e.id)),
    duplicate: () => append(selected.map((e) => duplicateElement(e))),
    remove: () => {
      // Gesperrte Elemente bleiben stehen (und ausgewählt, damit klar ist, warum).
      if (!unlocked.length) return;
      deleteElements(ref, index, unlocked.map((e) => e.id));
      pe.setSelection(selected.filter((e) => e.locked).map((e) => e.id));
    },
    copy: (e?: ClipboardEvent | React.ClipboardEvent) => {
      if (!selected.length) return false;
      const text = clipText(selected);
      clip = { els: structuredClone(selected), text, slideId: slide.id, pastes: 0 };
      if (e?.clipboardData) {
        e.clipboardData.setData('text/plain', text);
        e.clipboardData.setData(SLIDE_MIME, JSON.stringify(clip.els));
        e.preventDefault();
      } else void navigator.clipboard?.writeText(text).catch(() => undefined);
      return true;
    },
    cut: (e?: ClipboardEvent | React.ClipboardEvent) => {
      if (a.copy(e)) a.remove();
    },
    /** Einsetzen: Elemente aus der Zwischenablage (oder dem Arbeitsspeicher), sonst Text als neues Textfeld. */
    paste: (text?: string, json?: string) => {
      const fromClip = parseClip(json) ?? (clip && text?.trim() === clip.text ? clip.els : null);
      if (!fromClip && text?.trim()) {
        const t = text.trim().slice(0, 5000);
        const el = createTextElement(deck.aspect);
        el.doc = richFromText(t);
        el.h = Math.min(600, Math.max(120, Math.ceil(t.length / 28) * 56));
        el.y = Math.max(40, Math.round((SLIDE_H - el.h) / 2));
        append([el]);
        return true;
      }
      const els = fromClip ?? clip?.els;
      if (!els?.length) return false;
      const n = clip && clip.slideId === slide.id ? ++clip.pastes : 0;
      append(els.map((e) => ({ ...structuredClone(e), id: newId(), x: e.x + 40 * n, y: e.y + 40 * n })));
      return true;
    },
    order: (where: 'forward' | 'backward' | 'front' | 'back') => {
      if (ids.length) reorderElements(ref, index, ids, where);
    },
    toggleLock: () => {
      if (!ids.length) return;
      const lock = !selected.every((e) => e.locked);
      updateElements(ref, index, ids, () => ({ locked: lock }));
    },
    nudge: (dx: number, dy: number) => {
      if (!unlocked.length) return;
      updateElements(ref, index, unlocked.map((e) => e.id), (e) => ({ x: e.x + dx, y: e.y + dy }));
    },
    align: (kind: AlignKind, toSlide: boolean) => {
      const items = unlocked.map((e) => ({ id: e.id, geo: e }));
      if (!items.length) return;
      let target = { x: 0, y: 0, w: W, h: SLIDE_H };
      if (!toSlide && items.length > 1) {
        const bs = items.map((i) => rotatedBounds(i.geo));
        const x1 = Math.min(...bs.map((b) => b.x));
        const y1 = Math.min(...bs.map((b) => b.y));
        target = { x: x1, y: y1, w: Math.max(...bs.map((b) => b.x + b.w)) - x1, h: Math.max(...bs.map((b) => b.y + b.h)) - y1 };
      }
      const pos = alignGeos(items, kind, target);
      updateElements(ref, index, [...pos.keys()], (e) => ({ x: Math.round(pos.get(e.id)!.x), y: Math.round(pos.get(e.id)!.y) }));
    },
    distribute: (axis: 'h' | 'v') => {
      const pos = distributeGeos(unlocked.map((e) => ({ id: e.id, geo: e })), axis);
      if (pos.size) updateElements(ref, index, [...pos.keys()], (e) => ({ x: Math.round(pos.get(e.id)!.x), y: Math.round(pos.get(e.id)!.y) }));
    },
  };
  return a;
}
export type Actions = ReturnType<typeof makeActions>;
