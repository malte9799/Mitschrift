import type { Editor } from '@tiptap/core';
import { haptic } from '@/platform/haptic';
import { syncCompleted } from './taskDueDate';

/** Klickfläche der Checkbox in einer Aufgabenzeile – sie bedient sich selbst, die Block-Auswahl hält sich heraus. */
export const TASK_CHECK = '.b-task-check';

/** Klick auf eine Checkbox ohne ⌘/⇧ (die markieren weiterhin Blöcke). */
export const isTaskCheckPress = (e: MouseEvent) =>
  e.target instanceof Element && !(e.metaKey || e.ctrlKey || e.shiftKey) && !!e.target.closest(TASK_CHECK);

export interface CheckRow {
  top: number;
  bottom: number;
}

/**
 * Welche Zeilen ein Zug von Zeile `start` bis zur Höhe `y` erfasst: nach unten jede, deren Kästchen
 * erreicht ist, nach oben ebenso. Nur die Höhe zählt, seitliches Abdriften schadet also nicht.
 */
export function rowsInDrag(rows: CheckRow[], start: number, y: number): number[] {
  return rows.flatMap((r, i) => (i === start || (i > start ? y >= r.top : y <= r.bottom) ? [i] : []));
}

interface Box {
  pos: number;
  el: HTMLElement;
}

/** Spalte, Tabellenzelle oder die ganze Seite – ein Zug bleibt darin. */
const container = (el: Element) => el.closest('td,th,[data-column]');

/** Alle sichtbaren Aufgaben-Kästchen in Lesereihenfolge (eingeklappte Toggle-Inhalte fehlen). */
function boxes(editor: Editor): Box[] {
  const out: Box[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return;
    const dom = editor.view.nodeDOM(pos);
    // Die eigene Checkbox steht vor denen der Unteraufgaben.
    const el = dom instanceof HTMLElement ? dom.querySelector<HTMLElement>(TASK_CHECK) : null;
    if (el && el.getBoundingClientRect().height > 0) out.push({ pos, el });
  });
  return out;
}

/** Setzt den Haken an den Positionen; `false` als `history` hält die Änderung aus dem Rückgängig heraus. */
export function setChecked(editor: Editor, values: Map<number, boolean>, history = true): number[] {
  const tr = editor.state.tr;
  const changed: number[] = [];
  for (const [pos, checked] of values) {
    const node = tr.doc.nodeAt(pos);
    if (node?.type.name !== 'taskItem' || !!node.attrs.checked === checked) continue;
    tr.setNodeAttribute(pos, 'checked', checked);
    changed.push(pos);
  }
  if (!changed.length) return changed;
  if (!history) tr.setMeta('addToHistory', false);
  editor.view.dispatch(tr);
  return changed;
}

/** Spiegelt den Haken auf die verknüpften Termine – nacheinander, damit sich die Schreibvorgänge nicht überholen. */
export async function syncCheckedEvents(editor: Editor, positions: number[]) {
  const linked = positions.flatMap((pos) => {
    const node = editor.state.doc.nodeAt(pos);
    return node?.attrs.eventId ? [{ id: node.attrs.eventId as string, checked: !!node.attrs.checked }] : [];
  });
  for (const { id, checked } of linked) await syncCompleted(id, checked);
}

/**
 * Druck auf eine Checkbox: hakt sofort um; über weitere Zeilen gezogen bekommen diese denselben
 * Stand. Zurückziehen nimmt sie wieder heraus, Esc bricht ab. Am Ende steht alles als ein einziger
 * Rückgängig-Schritt im Verlauf.
 */
export function startCheckDrag(editor: Editor, pos: number, e: PointerEvent) {
  const all = boxes(editor);
  const origin = all.find((b) => b.pos === pos);
  const node = editor.state.doc.nodeAt(pos);
  if (!origin || !node) return;
  const target = !node.attrs.checked;
  const column = all.filter((b) => container(b.el) === container(origin.el));
  const start = column.indexOf(origin);
  /** Stand vor dem Zug, je angefasster Zeile. */
  const before = new Map<number, boolean>();
  let y = e.clientY;
  let raf = 0;

  function apply() {
    const rows = column.map((b) => b.el.getBoundingClientRect());
    const inside = new Set(rowsInDrag(rows, start, y).map((i) => column[i].pos));
    for (const p of inside) if (!before.has(p)) before.set(p, !!editor.state.doc.nodeAt(p)?.attrs.checked);
    return setChecked(editor, new Map([...before].map(([p, was]) => [p, inside.has(p) ? target : was])), false);
  }

  /** Beim Ziehen: Tick nur, wenn sich dabei wirklich ein Haken ändert. Der Druck selbst tickt nicht. */
  const applyDrag = () => {
    if (apply().length) haptic();
  };

  /** Am oberen/unteren Fensterrand mitscrollen. */
  function autoScroll() {
    const edge = 60;
    const dy = y < edge ? -(edge - y) / 3 : y > window.innerHeight - edge ? (y - (window.innerHeight - edge)) / 3 : 0;
    if (dy) {
      for (let el = editor.view.dom.parentElement; el; el = el.parentElement) {
        const { overflowY } = getComputedStyle(el);
        if ((overflowY !== 'auto' && overflowY !== 'scroll') || el.scrollHeight <= el.clientHeight) continue;
        el.scrollBy(0, dy);
        applyDrag();
        break;
      }
    }
    raf = requestAnimationFrame(autoScroll);
  }

  function onMove(ev: PointerEvent) {
    if (ev.pointerId !== e.pointerId) return;
    // Losgelassen, ohne dass wir es mitbekamen (Fensterwechsel): übernehmen.
    if (ev.pointerType === 'mouse' && ev.buttons === 0) return finish(true);
    y = ev.clientY;
    applyDrag();
    // Erst beim Ziehen mitscrollen – ein Tipp am unteren Rand soll nichts verschieben.
    if (!raf && Math.abs(y - e.clientY) > 8) raf = requestAnimationFrame(autoScroll);
  }

  function finish(keep: boolean) {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    if (editor.isDestroyed) return;
    const result = new Map([...before.keys()].map((p) => [p, !!editor.state.doc.nodeAt(p)?.attrs.checked]));
    setChecked(editor, before, false);
    if (keep) void syncCheckedEvents(editor, setChecked(editor, result));
  }

  const onUp = (ev: PointerEvent) => ev.pointerId === e.pointerId && finish(true);
  const onCancel = (ev: PointerEvent) => ev.pointerId === e.pointerId && finish(false);
  function onKey(ev: KeyboardEvent) {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    finish(false);
  }

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey, true);
  apply();
}
