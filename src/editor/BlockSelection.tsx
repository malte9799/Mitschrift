import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/react';
import { ownsKeys } from '@/ui/ownKeys';
import { pixelScale } from '@/app/docZoom';
import { blockUnits, caretAtUnitEnd, deleteUnits, isListItem, moveUnits, outermostCount, unitAt, unitRect, withDescendants, getBlockSelection, selectionKey } from './blockUnits';
import { barSticky, setBarSticky } from './BlockBar';
import { TABLE_UI } from '@/blocks/table/tableUi';
import { isTaskCheckPress } from './taskCheck';
import { haptic } from '@/platform/haptic';

export { getBlockSelection };

/**
 * Markiert die Blöcke an `positions` und legt die Textauswahl darüber, damit Format-Befehle greifen.
 * `force` setzt die Textauswahl auch bei unveränderter Markierung neu (z. B. nach einem Befehl in der Tabelle).
 */
export function setBlockSelection(editor: Editor, positions: number[], force = false) {
  if (editor.isDestroyed) return;
  const { state } = editor;
  // Unterpunkte gehören zu ihrem Listenpunkt und werden mit markiert.
  const sorted = withDescendants(state.doc, positions);
  const cur = getBlockSelection(state);
  if (!force && cur.length === sorted.length && cur.every((p, i) => p === sorted[i])) return;
  const tr = state.tr.setMeta(selectionKey, sorted);
  const lastNode = sorted.length ? state.doc.nodeAt(sorted[sorted.length - 1]) : null;
  if (lastNode) {
    const end = sorted[sorted.length - 1] + lastNode.nodeSize;
    tr.setSelection(TextSelection.between(state.doc.resolve(sorted[0]), state.doc.resolve(end)));
  }
  editor.view.dispatch(tr);
}

/**
 * „Alles auswählen“ (⌘A bzw. Menü): markiert alle Blöcke. Im Codeblock erst nur den ganzen Code,
 * ein zweites Mal dann alle Blöcke.
 */
export function selectAllBlocks(editor: Editor) {
  const { selection } = editor.state;
  const { $from } = selection;
  if (editor.view.hasFocus() && $from.parent.type.name === 'codeBlock' && selection.$to.parent === $from.parent) {
    const start = $from.start();
    const end = $from.end();
    if (selection.from !== start || selection.to !== end) {
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start, end)));
      return;
    }
  }
  (editor.view.dom as HTMLElement).blur();
  window.getSelection()?.removeAllRanges();
  setBlockSelection(editor, blockUnits(editor.state.doc).map((u) => u.pos));
}

/**
 * Chain für Format-Aktionen: Bei Block-Auswahl ohne Fokus (die Auswahl deckt die Blöcke ab
 * und bleibt bestehen), sonst wie gewohnt mit Fokus auf die Textauswahl.
 */
export function formatChain(editor: Editor) {
  return getBlockSelection(editor.state).length ? editor.chain() : editor.chain().focus();
}

/**
 * Vor dem Einfügen eines Blocks aus der Seitenleiste: Nichts Markiertes ersetzen, sondern
 * dahinter einfügen – bei Block-Auswahl hinter dem letzten markierten Block, bei einem
 * ausgewählten Block (z. B. gerade eingefügtes Diagramm) in einer neuen Zeile danach.
 */
export function prepareBlockInsert(editor: Editor) {
  const sel = getBlockSelection(editor.state);
  if (sel.length) {
    const last = sel[sel.length - 1];
    const node = editor.state.doc.nodeAt(last);
    const tr = editor.state.tr.setMeta(selectionKey, []);
    if (node) tr.setSelection(caretAtUnitEnd(tr.doc, last) ?? TextSelection.near(tr.doc.resolve(last + node.nodeSize), -1));
    editor.view.dispatch(tr);
  }
  const { selection } = editor.state;
  if (selection instanceof NodeSelection) {
    const after = selection.to;
    editor.chain().insertContentAt(after, { type: 'paragraph' }).setTextSelection(after + 1).run();
  }
}

/**
 * Hält die markierten Blöcke als ProseMirror-Plugin-State und zeichnet sie per Decoration.
 * Klassen direkt am DOM würde ProseMirror als Änderung werten und die Blöcke neu zeichnen.
 * Bei Dokument-Änderungen (z. B. alle markierten Blöcke fett/als Liste) wird die Auswahl
 * auf die betroffenen Blöcke nachgeführt statt verworfen.
 */
function blockSelectionPlugin() {
  return new Plugin<number[]>({
    key: selectionKey,
    state: {
      init: () => [],
      apply: (tr, value) => {
        const meta = tr.getMeta(selectionKey) as number[] | undefined;
        if (meta) return meta;
        if (!tr.docChanged || value.length === 0) return value;
        // Blöcke blieben erhalten (z. B. Stil geändert): jeden einzeln nachführen – sonst käme bei
        // lückenhafter Auswahl (⌘-Klick) alles dazwischen mit hinein.
        const starts = new Set(blockUnits(tr.doc).map((u) => u.pos));
        const mapped = value.map((p) => tr.mapping.map(p, -1));
        if (mapped.every((p) => starts.has(p)) && new Set(mapped).size === mapped.length) return mapped;
        const lastNode = tr.before.nodeAt(value[value.length - 1]);
        const from = tr.mapping.map(value[0], -1);
        const to = tr.mapping.map(value[value.length - 1] + (lastNode?.nodeSize ?? 0), 1);
        return blockUnits(tr.doc)
          .filter((u) => u.pos >= from && u.pos < to)
          .map((u) => u.pos);
      },
    },
    props: {
      decorations(state) {
        const decos = getBlockSelection(state).flatMap((pos) => {
          const node = state.doc.nodeAt(pos);
          return node ? [Decoration.node(pos, pos + node.nodeSize, { class: 'is-block-selected' })] : [];
        });
        return DecorationSet.create(state.doc, decos);
      },
    },
  });
}

const $parentIsCode = (sel: { $from: { parent: { type: { name: string } } } }) => sel.$from.parent.type.name === 'codeBlock';

/** Tippt der Nutzer gerade in ein Feld (Eingabe im Block, Menü, Leiste)? Dann gelten Tasten dem Feld. */
function isTyping(): boolean {
  const a = document.activeElement as HTMLElement | null;
  return !!a && (a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT');
}

/**
 * Tab-Navigation: markiert den nächsten (`dir` 1) bzw. vorigen (-1) sichtbaren Block hinter bzw. vor
 * der Markierung. Blöcke in zugeklappten Toggles werden übersprungen; am Rand bleibt alles, wie es ist.
 */
function stepSelection(editor: Editor, selected: number[], dir: 1 | -1) {
  const visible = blockUnits(editor.state.doc).filter((u) => unitRect(editor.view, u.pos));
  const target =
    dir === 1 ? visible.find((u) => u.pos > Math.max(...selected)) : visible.filter((u) => u.pos < Math.min(...selected)).pop();
  if (!target) return;
  setBlockSelection(editor, [target.pos]);
  const el = editor.view.nodeDOM(target.pos);
  if (el instanceof HTMLElement) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Klicks hier lassen Markierung und aktiven Block stehen: Optionsleiste, ihre Menüs, rechte Leiste. */
const KEEP_SELECTION = `.c-block-bar,.b-pop,.note-panel,.dialog-backdrop,${TABLE_UI}`;

/** Markierungsfläche: knapp um den Inhalt (inkl. Aufzählungszeichen), oben/unten leicht eingerückt. */
const HL_PAD_X = 10;
const HL_INSET_Y = 2;
/** Blöcke mit Fließtext bekommen eine Fläche, Grafiken und Kästen (Tabelle, Diagramm, Code, Hinweis …) nur einen Rahmen. */
const FILLED_BLOCKS = new Set(['listItem', 'taskItem', 'blockquote', 'toggleBlock', 'horizontalRule', 'callout', 'revision']);

type Highlight = { pos: number; top: number; left: number; height: number; width: number; outline: boolean; page?: boolean };

function measureHighlight(editor: Editor, pos: number, c: DOMRect, k = 1): Highlight | null {
  const r = unitRect(editor.view, pos);
  const node = editor.state.doc.nodeAt(pos);
  if (!r || !node || r.height <= 1) return null;
  // Seitenumbruch: nur die Lücke zwischen den Seiten-Karten markieren, so breit wie die Karten.
  if (node.type.name === 'horizontalRule' && node.attrs.variant === 'page') {
    const cs = getComputedStyle(editor.view.dom);
    const padY = (parseFloat(cs.paddingTop) || 0) * k;
    const padX = (parseFloat(cs.getPropertyValue('--page-pad-x')) || 0) * k;
    return { pos, top: r.top - c.top + padY, left: r.left - c.left - padX, height: r.height - 2 * padY, width: r.width + 2 * padX, outline: false, page: true };
  }
  const filled = (node.isTextblock && node.type.name !== 'codeBlock') || FILLED_BLOCKS.has(node.type.name);
  if (!filled) return { pos, top: r.top - c.top, left: r.left - c.left, height: r.height, width: r.width, outline: true };
  // Zitat und Hervorhebung (Strich-Darstellung): Fläche vorne bündig am Strich beginnen lassen, nicht davor;
  // hinten wie gewohnt mit Überstand.
  const isCalloutBar = node.type.name === 'callout' && node.attrs.style !== 'background';
  if (node.type.name === 'blockquote' || isCalloutBar) {
    return {
      pos,
      top: r.top - c.top + (HL_INSET_Y * k),
      left: r.left - c.left,
      height: r.height - 2 * (HL_INSET_Y * k),
      width: r.width + (HL_PAD_X * k),
      outline: false,
    };
  }
  // Normale Listenpunkte: das Aufzählungszeichen steht außerhalb des <li> im Einzug der Liste.
  let left = r.left;
  const el = editor.view.nodeDOM(pos);
  if (el instanceof HTMLElement && el.tagName === 'LI' && el.parentElement?.dataset.type !== 'taskList') {
    left -= parseFloat(getComputedStyle(el.parentElement!).paddingLeft) || 0;
  }
  left -= (HL_PAD_X * k);
  return { pos, top: r.top - c.top + (HL_INSET_Y * k), left: left - c.left, height: r.height - 2 * (HL_INSET_Y * k), width: r.right + (HL_PAD_X * k) - left, outline: false };
}

interface BlockSelectionProps {
  editor: Editor;
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Rubber-Band-Auswahl über mehrere Top-Level-Blöcke hinweg, analog zum Desktop-Editor:
 * Ziehen in einem leeren Bereich der Seite (auch Ränder, unter dem Text) zieht eine Box auf, die alle überstrichenen Blöcke
 * markiert. Ein erster Klick in einen Block markiert ihn ebenfalls (⌘-Klick nimmt Blöcke dazu,
 * ⇧-Klick markiert bis dorthin), erst der zweite geht hinein. ⌘C kopiert, Entf löscht,
 * Format-Aktionen der Seitenleiste wirken auf alle markierten Blöcke, mehrere lassen sich
 * gemeinsam verschieben.
 */
export function BlockSelection({ editor }: BlockSelectionProps) {
  const [dragRect, setDragRect] = useState<Rect | null>(null);
  const [selectedPositions, setSelectedPositions] = useState<number[]>([]);
  const selectedRef = useRef(selectedPositions);
  selectedRef.current = selectedPositions;
  const draggingGroupRef = useRef(false);
  const dropIndicatorRef = useRef<HTMLDivElement>(null);

  /** Alle Block-Einheiten (Listenpunkte einzeln) mit ihrem DOM-Element. */
  function getBlocks(): { pos: number; el: HTMLElement }[] {
    return blockUnits(editor.state.doc).flatMap((u) => {
      const el = editor.view.nodeDOM(u.pos);
      return el instanceof HTMLElement ? [{ pos: u.pos, el }] : [];
    });
  }

  /** Innerste Einheit, deren Element das Ziel enthält. */
  function blockAtTarget(t: Node | null): { pos: number; el: HTMLElement } | null {
    if (!t) return null;
    return getBlocks().filter((b) => b.el.contains(t)).pop() ?? null;
  }

  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    const THRESHOLD = 4;
    // Start relativ zum Editor gespeichert, damit die Box beim Scrollen am Inhalt „klebt“.
    let start: { x: number; y: number } | null = null;
    let last = { x: 0, y: 0 };
    let active = false;
    let raf = 0;

    /**
     * Arbeitet der Nutzer gerade in diesem Block? Cursor oder Eingabefeld darin, oder zuletzt
     * hineingeklickt – dann verhalten sich Klicks darin normal (Text, Knöpfe, Felder).
     */
    function isContext(block: { pos: number; el: HTMLElement }): boolean {
      const ae = document.activeElement;
      if (ae && ae !== dom && block.el.contains(ae)) return true;
      const sticky = barSticky(editor);
      if (sticky !== null && sticky === block.pos) return true;
      if (!editor.view.hasFocus()) return false;
      return unitAt(editor.state.doc, editor.state.selection.from)?.pos === block.pos;
    }

    /**
     * Was passiert beim Klick hier? `box` = leere Fläche, Box aufziehen; `block` = Klick in einen
     * Block, in dem gerade nicht gearbeitet wird, markiert ihn als Ganzes – egal ob Text, Knopf oder
     * Eingabefeld; `null` = normales Verhalten (Cursor, Buttons …).
     */
    function modeAt(e: MouseEvent): { kind: 'box' } | { kind: 'block'; pos: number } | null {
      const t = e.target;
      // Erst beim Klick nachschlagen – beim Mounten hängt der Editor evtl. noch nicht im DOM.
      if (!(t instanceof Element) || !dom.closest('.note-screen')?.contains(t)) return null;
      if (t.closest('.note-bar,.c-editor-draghandle,.c-insert-menu,.c-editor-toolbar')) return null;
      if (!dom.contains(t) || t === dom) {
        // Neben dem Text: Titel, Randnotizen & Co. behalten ihre Bedienung.
        return t.closest('input,textarea,button,select,[data-interactive]') ? null : { kind: 'box' };
      }
      const block = blockAtTarget(t);
      if (!block) return { kind: 'box' };
      // Leerer Platz neben einer schmalen Tabelle ist Rand, nicht die Tabelle.
      if (t.classList.contains('tableWrapper')) return { kind: 'box' };
      // Toggle-Pfeil klappt direkt auf/zu – wie das Aufzählungszeichen einer Liste.
      if (t.closest('.b-toggle-chevron')) return null;
      // Fußnoten, Formeln & Co. im Fließtext öffnen direkt ihren Editor.
      if (t.closest('[data-interactive]') && editor.state.doc.nodeAt(block.pos)?.isTextblock) return null;
      // In Tabellenzellen geht es direkt hinein, mit Maus wie Finger: „Erst markieren, dann hinein“ kostete jeden Zellwechsel
      // nach einer Pause einen Klick und machte das Aufziehen über mehrere Zellen unmöglich. Die ganze Tabelle markiert
      // der Block-Griff.
      if (t.closest('.tableWrapper td,.tableWrapper th')) return null;
      if (isContext(block)) return null;
      return { kind: 'block', pos: block.pos };
    }

    /** Der Klick nach dem Markieren darf nichts mehr auslösen (Knopf, Link, Umdrehen …). */
    function swallowClick() {
      const stop = (ev: Event) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener('click', stop, { capture: true, once: true });
      const release = () => {
        window.removeEventListener('mouseup', release, true);
        setTimeout(() => window.removeEventListener('click', stop, { capture: true }));
      };
      window.addEventListener('mouseup', release, true);
    }

    /** Markierungs-Anker für ⇧-Klick. */
    let anchor: number | null = null;

    /** ⌘-Klick nimmt einen Block dazu bzw. heraus, ⇧-Klick markiert alles bis dorthin. */
    function modifierSelect(e: MouseEvent, pos: number): boolean {
      const selected = selectedRef.current;
      const { doc } = editor.state;
      if (e.shiftKey && !(e.metaKey || e.ctrlKey)) {
        // Ohne Block-Markierung erweitert ⇧-Klick wie gewohnt die Textauswahl.
        if (!selected.length) return false;
        const units = blockUnits(doc).map((u) => u.pos);
        const from = units.indexOf(anchor !== null && selected.includes(anchor) ? anchor : selected[0]);
        const to = units.indexOf(pos);
        if (from < 0 || to < 0) return false;
        setBlockSelection(editor, units.slice(Math.min(from, to), Math.max(from, to) + 1));
        return true;
      }
      if (!(e.metaKey || e.ctrlKey)) return false;
      // Arbeitet man gerade in einem Block, zählt der als erster markierter.
      let base = selected;
      if (!base.length) {
        const sticky = barSticky(editor);
        const caret = editor.view.hasFocus() ? unitAt(doc, editor.state.selection.from)?.pos : undefined;
        const ctx = sticky !== null ? unitAt(doc, sticky)?.pos : caret;
        base = ctx !== undefined && ctx !== pos ? [ctx] : [];
      }
      const next = base.includes(pos) ? base.filter((p) => !withDescendants(doc, [pos]).includes(p)) : [...base, pos];
      anchor = pos;
      setBlockSelection(editor, next);
      return true;
    }

    function scrollParent(): HTMLElement {
      for (let el = dom.parentElement; el; el = el.parentElement) {
        const { overflowY } = getComputedStyle(el);
        if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) return el;
      }
      return document.scrollingElement as HTMLElement;
    }

    function update() {
      if (!start) return;
      const d = dom.getBoundingClientRect();
      const sx = start.x + d.left;
      const sy = start.y + d.top;
      const rect = {
        left: Math.min(sx, last.x),
        top: Math.min(sy, last.y),
        width: Math.abs(last.x - sx),
        height: Math.abs(last.y - sy),
      };
      setDragRect(rect);
      const hits: number[] = [];
      for (const { pos } of getBlocks()) {
        const r = unitRect(editor.view, pos);
        // Eingeklappte Toggle-Inhalte (Höhe 0) nicht mit der Box erfassen.
        if (r && r.height > 1 && r.bottom >= rect.top && r.top <= rect.top + rect.height) hits.push(pos);
      }
      setBlockSelection(editor, hits);
    }

    /** Am oberen/unteren Fensterrand beim Ziehen automatisch scrollen. */
    function autoScroll() {
      raf = 0;
      if (!active) return;
      const edge = 60;
      const dy = last.y < edge ? -(edge - last.y) / 3 : last.y > window.innerHeight - edge ? (last.y - (window.innerHeight - edge)) / 3 : 0;
      if (dy) {
        scrollParent().scrollBy(0, dy);
        update();
      }
      raf = requestAnimationFrame(autoScroll);
    }

    /** Rahmen einer breiten Tabelle selbst, also ihr Scrollbalken: nur scrollen, nichts markieren oder abwählen. */
    const isTableScroller = (t: EventTarget | null) => t instanceof Element && t.classList.contains('tableWrapper') && t.scrollWidth > t.clientWidth;

    function onMouseDown(e: MouseEvent) {
      if (e.button !== 0) return;
      // Ein vorheriger Drag, dessen mouseup nie ankam (Zeiger blieb beim Loslassen über einem
      // iframe – YouTube/Spotify schlucken dann das Event), hinterlässt sonst einen hängenden
      // start/active-Zustand, der den nächsten Klick verfälscht. Vor allem Weiteren bereinigen.
      if (start) onMouseUp();
      // Checkboxen haken direkt ab, ohne dass der Block erst markiert wird.
      if (isTaskCheckPress(e)) {
        if (selectedRef.current.length) setBlockSelection(editor, []);
        return;
      }
      // Klicks in der Optionsleiste, ihren Menüs und der rechten Leiste lassen die Auswahl stehen.
      if (e.target instanceof Element && e.target.closest(KEEP_SELECTION)) return;
      if (isTableScroller(e.target)) return e.stopPropagation();
      const selected = selectedRef.current;
      const clicked = e.target instanceof Node && dom.contains(e.target) && e.target !== dom ? blockAtTarget(e.target) : null;
      if (clicked && (e.metaKey || e.ctrlKey || e.shiftKey) && modifierSelect(e, clicked.pos)) {
        dom.blur();
        window.getSelection()?.removeAllRanges();
        setBarSticky(editor, null);
        swallowClick();
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      if (clicked && selected.includes(clicked.pos)) {
        // Mehrere markiert: die Gruppe lässt sich verschieben (eigener Handler).
        if (outermostCount(editor.state.doc, selected) > 1) return;
        // Zweiter Klick auf den markierten Block: normal hinein – Cursor setzen, Knopf drücken, Feld bearbeiten.
        // Der Block bleibt dabei aktiv (Optionsleiste), auch wenn der Klick keinen Fokus setzt.
        setBarSticky(editor, clicked.pos);
        setBlockSelection(editor, []);
        return;
      }
      const mode = modeAt(e);
      if (!mode) {
        if (selected.length) setBlockSelection(editor, []);
        // Klick im Block, in dem gerade gearbeitet wird: der bleibt aktiv; sonst (außerhalb) keiner.
        setBarSticky(editor, clicked ? clicked.pos : null);
        return;
      }
      setBarSticky(editor, null);
      if (mode.kind === 'block') {
        anchor = mode.pos;
        swallowClick();
      }
      const d = dom.getBoundingClientRect();
      start = { x: e.clientX - d.left, y: e.clientY - d.top };
      last = { x: e.clientX, y: e.clientY };
      active = false;
      setIframesInert(true);
      // Auch Eingabefelder in Blöcken (z. B. Sammlungs-Zelle) verlieren den Fokus.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== dom && dom.contains(focused)) focused.blur();
      if (mode.kind === 'block') {
        // Erster Klick: ganzen Block markieren statt Cursor setzen.
        dom.blur();
        window.getSelection()?.removeAllRanges();
        setBlockSelection(editor, [mode.pos]);
      } else {
        // Klick neben den Text (Ränder, Lücken): Cursor verschwindet.
        dom.blur();
        window.getSelection()?.removeAllRanges();
        setBlockSelection(editor, []);
      }
      // ProseMirror darf den Klick nicht sehen, sonst setzt es beim Loslassen doch den Cursor.
      if (dom.contains(e.target as Node)) e.stopPropagation();
      // Native Textauswahl verhindern – Box bzw. Block-Auswahl übernimmt.
      e.preventDefault();
    }

    function onMouseMove(e: MouseEvent) {
      if (!start) return;
      last = { x: e.clientX, y: e.clientY };
      if (!active) {
        const d = dom.getBoundingClientRect();
        if (Math.hypot(e.clientX - (start.x + d.left), e.clientY - (start.y + d.top)) < THRESHOLD) return;
        active = true;
        // Fokus aus dem Editor nehmen, damit Entf/⌘C auf die Blöcke wirken.
        dom.blur();
        window.getSelection()?.removeAllRanges();
        raf = requestAnimationFrame(autoScroll);
      }
      update();
    }

    function onMouseUp() {
      if (!start) return;
      start = null;
      active = false;
      cancelAnimationFrame(raf);
      setDragRect(null);
      setIframesInert(false);
    }

    /**
     * iframes (YouTube/Spotify-Einbettungen) schlucken mousemove/mouseup, sobald der Zeiger
     * darüber steht – der Browser routet die Events dann an das iframe-Dokument statt an
     * unser window, wodurch eine laufende Drag-Auswahl beim Überqueren hängen bleibt.
     * Während des Ziehens blenden wir sie daher für Zeigerereignisse aus.
     */
    function setIframesInert(inert: boolean) {
      dom.querySelectorAll('iframe').forEach((f) => {
        (f as HTMLIFrameElement).style.pointerEvents = inert ? 'none' : '';
      });
    }

    function onScroll() {
      if (active) update();
    }

    /** Pointer-Handler im Block (Ziehen, Skalieren, Verschieben …) sollen beim markierenden Klick nicht loslegen. */
    function onPointerDown(e: PointerEvent) {
      if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest(KEEP_SELECTION) || isTaskCheckPress(e)) return;
      const clicked = dom.contains(e.target) && e.target !== dom ? blockAtTarget(e.target) : null;
      if (!clicked) return;
      const selected = selectedRef.current;
      if (e.metaKey || e.ctrlKey || (e.shiftKey && selected.length)) return e.stopPropagation();
      if (selected.includes(clicked.pos)) return;
      if (modeAt(e)?.kind === 'block') e.stopPropagation();
    }

    // Capture-Phase: vor ProseMirrors eigenem mousedown-Handler.
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('scroll', onScroll, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getBlocks liest immer den aktuellen Editor-Stand
  }, [editor]);

  // Plugin registrieren; React-State spiegelt den Plugin-State (für Tastatur/Kopieren/Verschieben).
  useEffect(() => {
    editor.registerPlugin(blockSelectionPlugin());
    const sync = () => {
      const next = getBlockSelection(editor.state);
      setSelectedPositions((cur) => (cur.length === next.length && cur.every((p, i) => p === next[i]) ? cur : next));
    };
    editor.on('transaction', sync);
    return () => {
      editor.off('transaction', sync);
      if (!editor.isDestroyed) editor.unregisterPlugin(selectionKey);
    };
  }, [editor]);

  // Markierungsflächen: vom Griff (links vom Text) bis zum rechten Rand, auch bei eingerückten
  // Listenpunkten – nur die eigene Zeile, Unterpunkte bekommen eigene Flächen.
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const body = (editor.view.dom as HTMLElement).closest<HTMLElement>('.c-editor-body');
    setLayer(body);
    if (!body || selectedPositions.length === 0) {
      setHighlights([]);
      return;
    }
    const measure = () => {
      const c = body.getBoundingClientRect();
      // Viewport-Maße → Pixel im (CSS-gezoomten) Inhalt.
      const k = pixelScale(body);
      setHighlights(
        selectedPositions.flatMap((pos) => {
          const h = measureHighlight(editor, pos, c, k);
          return h ? [{ ...h, top: h.top / k, left: h.left / k, height: h.height / k, width: h.width / k }] : [];
        }),
      );
    };
    measure();
    // Neu vermessen, wenn sich das Layout ändert (Toggle auf-/zuklappen, Bilder laden, Fensterbreite).
    const ro = new ResizeObserver(measure);
    ro.observe(editor.view.dom);
    // Auf-/Zuklappen ändert erst die Klasse, die Höhe folgt animiert – auch Klassenwechsel beobachten.
    const mo = new MutationObserver(measure);
    mo.observe(editor.view.dom, { attributes: true, attributeFilter: ['class'], subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [editor, selectedPositions]);

  // ⌘C / ⌘X kopiert bzw. schneidet die markierten Blöcke aus – als echter ProseMirror-Ausschnitt,
  // damit Listen, Quiz & Co. beim Einfügen wieder als Blöcke ankommen.
  useEffect(() => {
    function onCopy(e: ClipboardEvent) {
      if (selectedPositions.length === 0 || ownsKeys(e.target) || isTyping()) return;
      const sel = window.getSelection();
      if (sel && sel.toString().length > 0) return;
      const { doc } = editor.state;
      const units = blockUnits(doc).filter((u) => selectedPositions.includes(u.pos));
      if (units.length === 0) return;
      const from = units[0].pos;
      const to = Math.max(...units.map((u) => u.pos + u.node.nodeSize));
      const { dom, text } = editor.view.serializeForClipboard(doc.slice(from, to));
      e.clipboardData?.setData('text/html', dom.innerHTML);
      e.clipboardData?.setData('text/plain', text);
      e.preventDefault();
      if (e.type === 'cut') {
        editor.view.dispatch(deleteUnits(editor.state.tr, selectedPositions));
        setBlockSelection(editor, []);
      }
    }
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    return () => {
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
    };
  }, [selectedPositions, editor]);

  // Seitenweite Tastenkürzel: ⌘A markiert alle Blöcke, ⌘Z/⌘⇧Z gehen immer an den Editor.
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || ownsKeys(e.target)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'a') return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      const isField = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      const inEditor = !!t && dom.contains(t);
      // Titel, Suche, Tag-Feld: eigenes natives Rückgängig/Alles markieren.
      if (isField && !inEditor) return;
      if (key === 'z') {
        // Auch Felder in Blöcken (Quiz, Karteikarten …) speichern über den Editor – dort gilt dessen Verlauf.
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) editor.commands.redo();
        else editor.commands.undo();
        return;
      }
      if (e.shiftKey || isField) return;
      e.preventDefault();
      e.stopPropagation();
      selectAllBlocks(editor);
    }
    // Capture-Phase: vor ProseMirrors eigener Tastenbehandlung und vor dem Browser-Standard.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [editor]);

  // Format-Kürzel (⌘B, ⌘I, ⇧⌘S, ⌥⌘1 …) gelten für alle markierten Blöcke: Bei Block-Auswahl hat der
  // Editor keinen Fokus, deshalb die Taste selbst an seine Tastenkürzel weiterreichen. Die Textauswahl
  // liegt dabei über allen markierten Blöcken (s. setBlockSelection).
  useEffect(() => {
    if (selectedPositions.length === 0) return;
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || ownsKeys(e.target) || isTyping()) return;
      // Alles markieren, Rückgängig und die Zwischenablage behandelt die Seite selbst.
      if (!e.altKey && ['a', 'z', 'c', 'x', 'v'].includes(e.key.toLowerCase())) return;
      setBlockSelection(editor, selectedPositions, true);
      const view = editor.view;
      if (!view.someProp('handleKeyDown', (f) => f(view, e))) return;
      e.preventDefault();
      // Vor den globalen Kürzeln der Menüleiste (⌘B = Seitenleiste …), die ebenfalls am Fenster hängen.
      e.stopImmediatePropagation();
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [editor, selectedPositions]);

  // Escape hebt die Auswahl auf; Entf/Backspace löscht die markierten Blöcke.
  useEffect(() => {
    if (selectedPositions.length === 0) return;
    function onKeyDown(e: KeyboardEvent) {
      // Tippen in Feldern (auch in Menüs der Optionsleiste) löscht keine markierten Blöcke.
      if (ownsKeys(e.target) || isTyping()) return;
      if (e.key === 'Escape') {
        setBlockSelection(editor, []);
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        // Markierte Listenpunkte ein-/ausrücken; die Auswahl wandert mit.
        const firstPos = Math.min(...selectedPositions);
        const first = editor.state.doc.nodeAt(firstPos);
        // ⇧Tab rückt nur eingerückte Punkte aus – oberste Punkte bleiben in der Liste, die Markierung springt.
        const $first = editor.state.doc.resolve(firstPos);
        const nested = $first.depth >= 2 && isListItem($first.node($first.depth - 1));
        if (first && isListItem(first) && (!e.shiftKey || nested)) {
          const type = first.type.name;
          if (e.shiftKey ? editor.chain().liftListItem(type).run() : editor.chain().sinkListItem(type).run()) return;
        }
        // Sonst (oder geht es nicht weiter ein/aus): Markierung zum nächsten bzw. vorigen sichtbaren Block.
        stepSelection(editor, selectedPositions, e.shiftKey ? -1 : 1);
        return;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        // Pfeil hoch/runter wandert die Markierung Block für Block.
        e.preventDefault();
        stepSelection(editor, selectedPositions, e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        // Pfeil links/rechts springt in den Schreibmodus: links an den Anfang, rechts ans Ende des Textes.
        const first = Math.min(...selectedPositions);
        const caret = caretAtUnitEnd(editor.state.doc, first);
        if (!caret) return;
        e.preventDefault();
        setBlockSelection(editor, []);
        const sel =
          e.key === 'ArrowRight'
            ? caret
            : TextSelection.create(editor.state.doc, editor.state.doc.resolve(caret.from).start());
        editor.view.dispatch(editor.state.tr.setSelection(sel));
        editor.view.focus();
        return;
      }
      if (
        e.key.length === 1 &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.isComposing &&
        selectedPositions.length === 1
      ) {
        // Leerer Textblock markiert: Tippen schreibt direkt hinein, ohne ihn erst anzuklicken.
        const node = editor.state.doc.nodeAt(selectedPositions[0]);
        const caret = node && (node.isTextblock || isListItem(node)) && !node.textContent ? caretAtUnitEnd(editor.state.doc, selectedPositions[0]) : null;
        if (caret && caret.$from.parent.type.name !== 'codeBlock' && caret.$from.parent.content.size === 0) {
          e.preventDefault();
          setBlockSelection(editor, []);
          const { tr } = editor.state;
          tr.setSelection(caret);
          tr.insertText(e.key);
          editor.view.dispatch(tr);
          editor.view.focus();
          return;
        }
      }
      if (e.key === 'Enter') {
        // Enter springt in den (ersten) markierten Block, ans Ende seines Texts.
        const caret = caretAtUnitEnd(editor.state.doc, Math.min(...selectedPositions));
        setBlockSelection(editor, []);
        if (caret) editor.view.dispatch(editor.state.tr.setSelection(caret));
        editor.view.focus();
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        editor.view.dispatch(deleteUnits(editor.state.tr, selectedPositions));
        setBlockSelection(editor, []);
        e.preventDefault();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editor, selectedPositions]);

  // Esc im Schreibmodus beendet das Schreiben und markiert den Block, in dem der Cursor stand.
  // ProseMirror behandelt Esc selbst (Ereignis ist dann schon „behandelt“), deshalb nicht auf defaultPrevented prüfen.
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing || ownsKeys(e.target)) return;
      // Offenes Slash-/Verlinken-Menü: Esc schließt erst das.
      if (document.querySelector('.c-insert-menu-popup')) return;
      if (!(e.target instanceof HTMLElement) || !dom.contains(e.target)) return;
      if (getBlockSelection(editor.state).length) return;
      let pos: number | undefined;
      if (e.target === dom) {
        const { selection, doc } = editor.state;
        if (!selection.empty || $parentIsCode(selection)) return;
        pos = unitAt(doc, selection.from)?.pos;
      } else {
        // Feld im Block (Karteikarte, Quiz, Zelle …): eine Ebene hoch = der ganze Block.
        pos = blockAtTarget(e.target)?.pos;
      }
      if (pos === undefined) return;
      e.preventDefault();
      e.target.blur();
      dom.blur();
      window.getSelection()?.removeAllRanges();
      setBarSticky(editor, null);
      setBlockSelection(editor, [pos]);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editor]);

  // Die markierte Gruppe per Maus an eine andere Stelle ziehen.
  useEffect(() => {
    const dom = editor.view.dom as HTMLElement;
    // Nur bei mehreren eigenständigen Blöcken – ein Block mit Unterpunkten zählt als einer.
    if (outermostCount(editor.state.doc, selectedPositions) < 2) return;

    let dragStarted = false;
    /** Zuletzt angezeigte Einfügestelle. */
    let slot = '';
    let startEl: HTMLElement | null = null;
    let startClientX = 0;
    let startClientY = 0;
    const DRAG_THRESHOLD = 4;

    /** Einheit unter dem Mauszeiger (ohne markierte), samt ihrer eigenen Fläche. */
    function overUnit(e: MouseEvent) {
      const b = blockAtTarget(document.elementFromPoint(e.clientX, e.clientY));
      if (!b || selectedPositions.includes(b.pos)) return null;
      const r = unitRect(editor.view, b.pos);
      return r ? { pos: b.pos, rect: r, before: e.clientY < r.top + r.height / 2 } : null;
    }

    function onMouseDown(e: MouseEvent) {
      if (e.button !== 0 || isTaskCheckPress(e)) return;
      const block = blockAtTarget(e.target instanceof Node ? e.target : null);
      if (!block || !selectedPositions.includes(block.pos)) return;
      const blockEl = block.el;
      // Auf einem markierten Block: Verschieben statt Rubber-Band-Neustart/Textauswahl.
      e.stopPropagation();
      e.preventDefault();
      startEl = blockEl;
      startClientX = e.clientX;
      startClientY = e.clientY;
      dragStarted = false;
      slot = '';
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    }

    function onMouseMove(e: MouseEvent) {
      if (!startEl) return;
      if (!dragStarted) {
        const dx = e.clientX - startClientX;
        const dy = e.clientY - startClientY;
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        dragStarted = true;
        draggingGroupRef.current = true;
        document.body.classList.add('is-dragging-blocks');
      }
      const indicator = dropIndicatorRef.current;
      if (!indicator) return;
      const over = overUnit(e);
      if (!over) {
        indicator.style.display = 'none';
        return;
      }
      if (slot !== `${over.pos}|${over.before}`) haptic();
      slot = `${over.pos}|${over.before}`;
      indicator.style.display = 'block';
      indicator.style.left = `${over.rect.left}px`;
      indicator.style.width = `${over.rect.width}px`;
      indicator.style.top = `${over.before ? over.rect.top : over.rect.bottom}px`;
    }

    function onMouseUp(e: MouseEvent) {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      const indicator = dropIndicatorRef.current;
      const wasDragging = dragStarted;
      dragStarted = false;
      startEl = null;
      draggingGroupRef.current = false;
      document.body.classList.remove('is-dragging-blocks');
      if (indicator) indicator.style.display = 'none';
      if (!wasDragging) {
        // Einfacher Klick auf einen markierten Block ohne Ziehen: Auswahl aufheben, Cursor setzen.
        const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
        setBlockSelection(editor, []);
        if (coords) editor.chain().focus().setTextSelection(coords.pos).run();
        return;
      }

      const over = overUnit(e);
      if (!over) return;
      const tr = editor.state.tr;
      if (moveUnits(tr, selectedPositions, over.pos, over.before)) editor.view.dispatch(tr);
      setBlockSelection(editor, []);
    }

    dom.addEventListener('mousedown', onMouseDown, { capture: true });
    return () => {
      dom.removeEventListener('mousedown', onMouseDown, { capture: true });
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [editor, selectedPositions]);

  return (
    <>
      {layer &&
        createPortal(
          highlights.map((h) => (
            <div
              key={h.pos}
              className={`c-block-highlight${h.outline ? ' is-outline' : ''}${h.page ? ' is-page' : ''}`}
              style={{ left: h.left, top: h.top, height: h.height, width: h.width }}
            />
          )),
          layer,
        )}
      {createPortal(
        <div className="c-block-selection-layer" aria-hidden="true">
          {dragRect && (
            <div
              className="c-block-selection-box"
              style={{ left: dragRect.left, top: dragRect.top, width: dragRect.width, height: dragRect.height }}
            />
          )}
          <div ref={dropIndicatorRef} className="c-block-selection-drop" style={{ display: 'none' }} />
        </div>,
        document.body,
      )}
    </>
  );
}
