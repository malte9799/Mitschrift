import { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { pixelScale } from '@/app/docZoom';
import { setBlockSelection } from './BlockSelection';
import { moveUnits, unitAt, unitRect } from './blockUnits';
import { haptic } from '@/platform/haptic';

interface DragHandleProps {
  editor: Editor;
}

/** So weit links neben dem Text bleibt der Griff sichtbar (px). */
const GUTTER = 72;

/** Bei diesen Blöcken sitzt der Griff vertikal mittig statt auf Höhe der ersten Zeile. */
const CENTERED = new Set(['blockquote', 'horizontalRule']);

const DRAG_TYPE = 'application/x-mitschrift-block';


/** Findet die Block-Einheit (Block bzw. einzelner Listenpunkt) auf Höhe `clientY`. */
function blockAt(editor: Editor, clientY: number): { pos: number; el: HTMLElement; rect: DOMRect } | null {
  const dom = editor.view.dom as HTMLElement;
  const rect = dom.getBoundingClientRect();
  const top = Math.min(Math.max(clientY, rect.top + 1), rect.bottom - 1);
  // Etwas weiter rechts messen, damit auch eingerückte Listenpunkte getroffen werden.
  const coords = editor.view.posAtCoords({ left: rect.left + 64, top }) ?? editor.view.posAtCoords({ left: rect.left + 24, top });
  if (!coords) return null;
  const p = coords.inside >= 0 ? coords.inside : coords.pos;
  const unit = unitAt(editor.state.doc, p);
  if (!unit) return null;
  const el = editor.view.nodeDOM(unit.pos);
  const r = unitRect(editor.view, unit.pos);
  if (!(el instanceof HTMLElement) || !r) return null;
  return { pos: unit.pos, el, rect: r };
}

/**
 * Griff links neben dem Block unter dem Mauszeiger. Der Griff verschiebt
 * Top-Level-Blöcke per HTML5-Drag&Drop; eine Linie zeigt das Ziel an.
 */
export function DragHandle({ editor }: DragHandleProps) {
  const handleRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const hoverPos = useRef<number | null>(null);
  const dragFrom = useRef<number | null>(null);

  useEffect(() => {
    // Der ganze Editor-Körper, damit der Griff (links außerhalb des Texts) mit dazugehört.
    const container = (editor.view.dom as HTMLElement).closest<HTMLElement>('.c-editor-body');
    if (!container) return;

    function hide() {
      handleRef.current?.classList.remove('is-visible');
      unpeek();
    }

    // Auf dem ganzen Fenster lauschen: Der Griff liegt links außerhalb des
    // Editor-Körpers, der Weg vom Text dorthin darf ihn nicht ausblenden.
    function onMouseMove(e: MouseEvent) {
      const handle = handleRef.current;
      if (!handle || dragFrom.current !== null) return;
      // Über dem Griff selbst nicht neu positionieren, sonst springt er weg.
      if (e.target instanceof Node && handle.contains(e.target)) return;
      const c = container!.getBoundingClientRect();
      if (e.clientX < c.left - GUTTER || e.clientX > c.right || e.clientY < c.top || e.clientY > c.bottom) return hide();
      const block = blockAt(editor, e.clientY);
      if (!block) return;
      const blockRect = block.rect;
      const lineHeight = parseFloat(getComputedStyle(block.el).lineHeight) || 28;
      const type = editor.state.doc.nodeAt(block.pos)?.type.name ?? '';
      const centered = CENTERED.has(type);
      handle.classList.toggle('is-table', type === 'table');
      const offset = Math.max(0, (centered ? blockRect.height : Math.min(lineHeight, blockRect.height)) / 2 - 14);
      handle.style.top = `${(blockRect.top - c.top) / pixelScale(container!) + offset}px`;
      handle.classList.add('is-visible');

      hoverPos.current = block.pos;
    }

    function dropTarget(e: DragEvent) {
      const block = blockAt(editor, e.clientY);
      if (!block) return null;
      return { ...block, before: e.clientY < block.rect.top + block.rect.height / 2 };
    }

    /** Zuletzt angezeigte Einfügestelle. */
    let slot = '';

    function onDragOver(e: DragEvent) {
      if (dragFrom.current === null) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      const target = dropTarget(e);
      const indicator = indicatorRef.current;
      if (!indicator || !target) return;
      const c = container!.getBoundingClientRect();
      if (slot !== `${target.pos}|${target.before}`) haptic();
      slot = `${target.pos}|${target.before}`;
      indicator.style.display = 'block';
      const k = pixelScale(container!);
      indicator.style.left = `${(target.rect.left - c.left) / k}px`;
      indicator.style.width = `${target.rect.width / k}px`;
      indicator.style.top = `${((target.before ? target.rect.top - 4 : target.rect.bottom + 4) - c.top) / k}px`;
    }

    function onDrop(e: DragEvent) {
      const from = dragFrom.current;
      if (from === null) return;
      e.preventDefault();
      e.stopPropagation();
      const target = dropTarget(e);
      cleanup();
      if (!target) return;

      const tr = editor.state.tr;
      if (moveUnits(tr, [from], target.pos, target.before)) editor.view.dispatch(tr.scrollIntoView());
    }

    function cleanup() {
      dragFrom.current = null;
      slot = '';
      if (indicatorRef.current) indicatorRef.current.style.display = 'none';
      document.body.classList.remove('is-dragging-blocks');
      container!.querySelectorAll('.is-drag-source').forEach((el) => el.classList.remove('is-drag-source'));
    }

    window.addEventListener('mousemove', onMouseMove);
    document.documentElement.addEventListener('mouseleave', hide);
    container.addEventListener('dragover', onDragOver, true);
    container.addEventListener('drop', onDrop, true);
    window.addEventListener('dragend', cleanup);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.documentElement.removeEventListener('mouseleave', hide);
      container.removeEventListener('dragover', onDragOver, true);
      container.removeEventListener('drop', onDrop, true);
      window.removeEventListener('dragend', cleanup);
    };
  }, [editor]);

  /** Über dem Griff einer Tabelle: Passt sie nicht in den Text, klappt sie ganz auf (tableReveal.ts). */
  function peek() {
    const pos = hoverPos.current;
    const el = pos === null ? null : editor.view.nodeDOM(pos);
    if (el instanceof HTMLElement && el.classList.contains('tableWrapper')) el.classList.add('is-peek');
  }

  function unpeek() {
    (editor.view.dom as HTMLElement).querySelectorAll('.is-peek').forEach((el) => el.classList.remove('is-peek'));
  }

  /** Klick auf den Griff (ohne Ziehen): den ganzen Block markieren. */
  function select() {
    if (hoverPos.current !== null) setBlockSelection(editor, [hoverPos.current]);
  }

  function onDragStart(e: React.DragEvent) {
    unpeek();
    const pos = hoverPos.current;
    if (pos === null) return;
    const el = editor.view.nodeDOM(pos);
    dragFrom.current = pos;
    e.dataTransfer.setData(DRAG_TYPE, String(pos));
    e.dataTransfer.effectAllowed = 'move';
    if (el instanceof HTMLElement) {
      e.dataTransfer.setDragImage(el, 0, 12);
      requestAnimationFrame(() => el.classList.add('is-drag-source'));
    }
    document.body.classList.add('is-dragging-blocks');
  }

  return (
    <>
      <div ref={handleRef} className="c-editor-draghandle" onMouseEnter={peek} onMouseLeave={unpeek}>
        <span className="c-editor-draghandle-grip" draggable onClick={select} onDragStart={onDragStart} aria-label="Block verschieben">
          <Icon name="grip" />
        </span>
      </div>
      <div ref={indicatorRef} className="c-editor-drop-indicator" style={{ display: 'none' }} />
    </>
  );
}
