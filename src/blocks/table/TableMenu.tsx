import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/react';
import { useEditorTick } from '@/editor/useEditable';
import { BarButton, BarSep } from '@/editor/BlockBar';
import { getBlockSelection, setBlockSelection } from '@/editor/BlockSelection';
import { Popover } from '@/blocks/collection/Popover';
import { useIsMobile } from '@/hooks/useMedia';
import { Icon } from '@/ui/Icon';
import { appendLine, cellActions, insertAfterSelection, lineActions, mergeSelection, selectionCanMerge, tableActions, type TableActions } from './tableActions';
import { keepTableActive, measuredWidths, measureTable, selectLines } from './tableDom';
import { lineRange, MAX_COL_WIDTH, MAX_ROW_HEIGHT, MIN_COL_WIDTH, MIN_ROW_HEIGHT, selectedTable, setColumnWidths, setRowHeight, tableRef, type Axis } from './tableModel';

// ---------- Fläche: Popover bzw. Blatt ----------

/**
 * Menü der Tabelle: am Computer ein Popover am Anker, am Handy ein Blatt von unten. Das Popover taugt dort nicht –
 * es schließt beim Scrollen, und genau das passiert, wenn die Bildschirmtastatur zugeht.
 */
export function TableMenuSurface({ anchor, title, onClose, children }: { anchor: HTMLElement; title: string; onClose: () => void; children: ReactNode }) {
  const mobile = useIsMobile();
  if (!mobile)
    return (
      <Popover anchor={anchor} onClose={onClose} label={title}>
        {children}
      </Popover>
    );
  return <TableSheet title={title} onClose={onClose}>{children}</TableSheet>;
}

function TableSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    // Tastatur zu: Das Blatt liegt sonst dahinter.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.isContentEditable) focused.blur();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return createPortal(
    <>
      <div className="sheet-backdrop is-menu c-table-sheet-backdrop" onClick={onClose} />
      <div className="msheet c-table-sheet" role="dialog" aria-label={title}>
        <div className="sheet-head">
          <strong className="msheet-title">{title}</strong>
          <button type="button" className="sheet-done" onClick={onClose}>
            Fertig
          </button>
        </div>
        <div className="msheet-body">{children}</div>
      </div>
    </>,
    document.body,
  );
}

function ActionList({ actions, onClose }: { actions: TableActions; onClose: () => void }) {
  return (
    <div className="b-pop-list">
      {actions.map((a, i) =>
        a ? (
          <button
            key={a.label}
            type="button"
            className={`b-pop-item${a.danger ? ' is-danger' : ''}`}
            aria-pressed={a.checked}
            disabled={a.disabled}
            onClick={() => {
              // Erst schließen, dann ausführen: Das Popover gibt beim Schließen den Fokus an seinen Anker zurück.
              if (!a.keepOpen) onClose();
              a.run();
            }}
          >
            <Icon name={a.icon} className="b-pop-icon" />
            {a.label}
            {a.checked && <Icon name="check" className="b-pop-check" />}
          </button>
        ) : (
          <hr key={i} className="b-pop-sep" />
        ),
      )}
    </div>
  );
}

// ---------- Zeile / Spalte ----------

/** Breite bzw. Höhe in Schritten – ohne Ziehen, für Finger und Tastatur. */
function SizeStepper({ editor, axis }: { editor: Editor; axis: Axis }) {
  const sel = selectedTable(editor.state);
  if (!sel) return null;
  const { table, rect } = sel;
  const row = axis === 'row';
  const [from, to] = row ? lineRange(table.map, axis, rect.top, rect.bottom) : lineRange(table.map, axis, rect.left, rect.right);
  const geo = measureTable(editor.view, table);
  if (!geo) return null;
  const edges = row ? geo.rows : geo.cols;
  const now = Math.round(edges[from + 1] - edges[from]);
  const [min, max, step] = row ? [MIN_ROW_HEIGHT, MAX_ROW_HEIGHT, 8] : [MIN_COL_WIDTH, MAX_COL_WIDTH, 20];
  const ownHeight = row && !!table.node.child(from).attrs.height;

  function set(size: number | null) {
    const tr = editor.state.tr;
    if (row) for (let i = from; i < to; i++) setRowHeight(tr, table.pos, i, size);
    else {
      const widths = measuredWidths(editor.view, table);
      if (!widths || !size) return;
      setColumnWidths(tr, table.pos, widths.map((w, i) => (i >= from && i < to ? size : w)));
    }
    editor.view.dispatch(tr);
  }
  const by = (dir: -1 | 1) => () => set(Math.min(max, Math.max(min, now + dir * step)));

  return (
    <div className="c-table-size">
      <span>{row ? 'Höhe' : 'Breite'}</span>
      {ownHeight && (
        <button type="button" className="c-table-size-auto" onClick={() => set(null)}>
          Automatisch
        </button>
      )}
      <div className="c-table-stepper">
        <button type="button" aria-label={row ? 'Niedriger' : 'Schmaler'} disabled={row ? !ownHeight : now <= min} onClick={by(-1)}>
          <Icon name="minus" />
        </button>
        <output>{now}</output>
        <button type="button" aria-label={row ? 'Höher' : 'Breiter'} disabled={now >= max} onClick={by(1)}>
          <Icon name="plus" />
        </button>
      </div>
    </div>
  );
}

/** Menü der markierten Zeile(n) bzw. Spalte(n). */
export function LineMenu({ editor, axis, anchor, onClose }: { editor: Editor; axis: Axis; anchor: HTMLElement; onClose: () => void }) {
  useEditorTick(editor);
  return (
    <TableMenuSurface anchor={anchor} title={axis === 'row' ? 'Zeile' : 'Spalte'} onClose={onClose}>
      <SizeStepper editor={editor} axis={axis} />
      <ActionList actions={lineActions(editor, axis)} onClose={onClose} />
    </TableMenuSurface>
  );
}

// ---------- Optionsleiste ----------

interface TableOptionsProps {
  editor: Editor;
  /** Position der Tabelle im Dokument. */
  pos: number;
  /** Cursor steht in einer Zelle – dann Zeilen-/Spalten-Aktionen dort, sonst für die ganze Tabelle. */
  inCell: boolean;
}

type OpenMenu = { kind: Axis | 'cell' | 'table'; anchor: HTMLElement };

/** Optionen der Tabelle in der Block-Leiste: je nachdem, ob die Tabelle markiert ist oder der Cursor in einer Zelle steht. */
export function TableOptions({ editor, pos, inCell }: TableOptionsProps) {
  useEditorTick(editor);
  const mobile = useIsMobile();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const close = () => setMenu(null);
  useEffect(close, [inCell]);

  const toggle = (kind: OpenMenu['kind']) => (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (menu?.kind === kind) return close();
    if (kind === 'row' || kind === 'col') selectLines(editor, kind);
    else if (inCell) keepTableActive(editor, pos);
    setMenu({ kind, anchor: e.currentTarget });
  };
  /** Ganze Tabelle markiert: Die Markierung überlebt den Befehl. */
  const marked = (fn: () => void) => () => {
    const was = getBlockSelection(editor.state).length > 0;
    fn();
    if (was) setBlockSelection(editor, [pos], true);
  };

  const tableButton = <BarButton icon="table" label="Tabelle einstellen" text="Tabelle" chevron active={menu?.kind === 'table'} onClick={toggle('table')} />;
  const menus = menu && (
    <>
      {(menu.kind === 'row' || menu.kind === 'col') && <LineMenu editor={editor} axis={menu.kind} anchor={menu.anchor} onClose={close} />}
      {menu.kind === 'cell' && (
        <TableMenuSurface anchor={menu.anchor} title="Zellen" onClose={close}>
          <ActionList actions={cellActions(editor)} onClose={close} />
        </TableMenuSurface>
      )}
      {menu.kind === 'table' && tableRef(editor.state.doc, pos) && (
        <TableMenuSurface anchor={menu.anchor} title="Tabelle" onClose={close}>
          <ActionList actions={tableActions(editor, pos).map((a) => a && (inCell ? a : { ...a, run: marked(a.run) }))} onClose={close} />
        </TableMenuSurface>
      )}
    </>
  );

  if (!inCell) {
    return (
      <div className="c-block-bar-group c-table-bar">
        <BarButton icon="rowAdd" label="Zeile anhängen" text="Zeile" onClick={marked(() => appendLine(editor, pos, 'row'))} />
        <BarButton icon="colAdd" label="Spalte anhängen" text="Spalte" onClick={marked(() => appendLine(editor, pos, 'col'))} />
        <BarSep />
        {tableButton}
        {menus}
      </div>
    );
  }

  return (
    <div className="c-block-bar-group c-table-bar">
      {!mobile && (
        <>
          <BarButton icon="rowAdd" label="Zeile darunter" onClick={() => insertAfterSelection(editor, 'row')} />
          <BarButton icon="colAdd" label="Spalte rechts" onClick={() => insertAfterSelection(editor, 'col')} />
          <BarSep />
        </>
      )}
      <BarButton icon="tableRows" label="Zeile bearbeiten" text="Zeile" chevron active={menu?.kind === 'row'} onClick={toggle('row')} />
      <BarButton icon="tableCols" label="Spalte bearbeiten" text="Spalte" chevron active={menu?.kind === 'col'} onClick={toggle('col')} />
      {selectionCanMerge(editor) ? (
        <BarButton icon="cellMerge" label="Zellen verbinden" text="Verbinden" onClick={() => mergeSelection(editor)} />
      ) : (
        <BarButton icon="cellMerge" label="Zellen verbinden und teilen" text="Zellen" chevron active={menu?.kind === 'cell'} onClick={toggle('cell')} />
      )}
      {tableButton}
      {menus}
    </div>
  );
}
