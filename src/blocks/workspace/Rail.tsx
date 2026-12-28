/**
 * Leiste mit Vorschaubildern (Folien bzw. Seiten): Auswahl, Mehrfachauswahl, Ziehen, Tastatur, Menü.
 * Am Desktop links, am Handy als Streifen unten (Stil in styles/workspace.css).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { showContextMenu, CTX_SEP, type CtxEntry } from '@/ui/contextMenu';
import { Icon } from '@/ui/Icon';
import { haptic } from '@/platform/haptic';

export interface RailItem {
  id: string;
  /** Übersprungene Folie: blass, mit Symbol. */
  skip?: boolean;
}

export interface RailProps {
  items: RailItem[];
  index: number;
  editable: boolean;
  mobile: boolean;
  /** „Folie“ / „Seite“ und Mehrzahl, für Beschriftungen. */
  noun: [one: string, many: string];
  thumb: (index: number) => ReactNode;
  onActive: (index: number) => void;
  /** Neue Folie/Seite nach Index `after`. */
  onAdd: (after: number) => void;
  /** Dupliziert und gibt die IDs der Kopien zurück (werden ausgewählt). */
  onDuplicate: (indices: number[]) => string[];
  onDelete: (indices: number[]) => void;
  /** Vor den Eintrag schieben, der jetzt Index `to` hat (`to` = Anzahl → ans Ende). */
  onMove: (indices: number[], to: number) => void;
  /** Darf auch alles gelöscht werden (Handschrift behält dann eine leere Seite)? */
  canDeleteAll?: boolean;
  /** Weitere Menüeinträge für die Auswahl. */
  extraMenu?: (indices: number[]) => CtxEntry[];
}

export function Rail({ items, index, editable, mobile, noun: [one, many], thumb, onActive, onAdd, onDuplicate, onDelete, onMove, canDeleteAll, extraMenu }: RailProps) {
  const [picked, setPicked] = useState<string[]>([]);
  const alive = picked.filter((id) => items.some((x) => x.id === id));
  // Eine Mehrfachauswahl gilt nur, solange die aktive Folie/Seite dazugehört (z. B. nicht mehr nach Scrollen).
  const sel = new Set(alive.includes(items[index]?.id) ? alive : items[index] ? [items[index].id] : []);
  const anchor = useRef(index);
  const dragging = useRef<number[] | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  const indicesOf = (ids: Set<string>) => items.flatMap((s, i) => (ids.has(s.id) ? [i] : []));
  const range = (a: number, b: number) => items.slice(Math.min(a, b), Math.max(a, b) + 1).map((s) => s.id);

  // Aktiven Eintrag in Sicht halten (nur die Leiste scrollt, nicht die Seite).
  useEffect(() => {
    const li = listRef.current?.children[index] as HTMLElement | undefined;
    const nav = listRef.current?.parentElement;
    if (!li || !nav) return;
    const r = li.getBoundingClientRect();
    const n = nav.getBoundingClientRect();
    if (mobile) {
      if (r.left < n.left || r.right > n.right) nav.scrollLeft += r.left - n.left - (n.width - r.width) / 2;
    } else if (r.top < n.top) nav.scrollTop += r.top - n.top - 8;
    else if (r.bottom > n.bottom) nav.scrollTop += r.bottom - n.bottom + 8;
  }, [index, mobile]);

  const click = (e: React.MouseEvent, i: number) => {
    const id = items[i].id;
    if (e.shiftKey) setPicked(range(anchor.current, i));
    else if (e.metaKey || e.ctrlKey) {
      const next = new Set(sel);
      if (next.has(id) && next.size > 1) {
        next.delete(id);
        setPicked([...next]);
        // Die abgewählte war aktiv: auf eine der übrigen wechseln.
        if (i === index) onActive(indicesOf(next)[0]);
        return;
      }
      next.add(id);
      setPicked([...next]);
      anchor.current = i;
    } else {
      setPicked([id]);
      anchor.current = i;
    }
    onActive(i);
  };

  const remove = (ids: Set<string>) => {
    const idx = indicesOf(ids);
    if (!idx.length || (!canDeleteAll && idx.length >= items.length)) return;
    onDelete(idx);
    setPicked([]);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const onThumb = !!(e.target as HTMLElement).closest('.ws-rail-btn');
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const step = k === 'ArrowUp' || k === 'ArrowLeft' ? -1 : k === 'ArrowDown' || k === 'ArrowRight' ? 1 : 0;
    if (step) {
      done();
      const n = Math.max(0, Math.min(items.length - 1, index + step));
      if (e.shiftKey) setPicked(range(anchor.current, n));
      else {
        setPicked([items[n].id]);
        anchor.current = n;
      }
      onActive(n);
      (listRef.current?.children[n]?.querySelector('.ws-rail-btn') as HTMLElement | null)?.focus({ preventScroll: true });
    } else if (editable && onThumb && k === 'Enter') {
      done();
      onAdd(index);
    } else if (editable && onThumb && (k === 'Backspace' || k === 'Delete')) {
      done();
      remove(sel);
    }
  };

  const menu = (e: React.MouseEvent, i: number) => {
    if (!editable) return;
    const own = !sel.has(items[i].id);
    const ids = own ? new Set([items[i].id]) : new Set(sel);
    if (own) {
      setPicked([items[i].id]);
      onActive(i);
    }
    const idx = indicesOf(ids);
    const first = idx[0];
    const last = idx[idx.length - 1];
    const n = idx.length;
    showContextMenu(e, [
      { label: `Neue ${one} danach`, action: () => onAdd(last) },
      { label: n > 1 ? `${n} ${many} duplizieren` : 'Duplizieren', action: () => setPicked(onDuplicate(idx)) },
      ...(extraMenu?.(idx) ?? []),
      CTX_SEP,
      { label: 'Nach vorn', disabled: first === 0, action: () => onMove(idx, first - 1) },
      { label: 'Nach hinten', disabled: last >= items.length - 1, action: () => onMove(idx, last + 2) },
      CTX_SEP,
      { label: n > 1 ? `${n} ${many} löschen` : 'Löschen', shortcut: '⌫', danger: true, disabled: !canDeleteAll && n >= items.length, action: () => remove(ids) },
    ]);
  };

  return (
    <nav className="ws-rail" aria-label={many} onKeyDown={onKeyDown} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}>
      <ol className="ws-rail-list" ref={listRef}>
        {items.map((s, i) => (
          <li
            key={s.id}
            className={`ws-rail-item${i === index ? ' is-active' : ''}${sel.has(s.id) ? ' is-sel' : ''}${s.skip ? ' is-skip' : ''}`}
            draggable={editable && !mobile}
            onDragStart={(e) => {
              const idx = sel.has(s.id) ? indicesOf(sel) : [i];
              dragging.current = idx;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-ws-rail', JSON.stringify(idx));
            }}
            onDragOver={(e) => {
              if (!dragging.current) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              const next = e.clientY < r.top + r.height / 2 ? i : i + 1;
              if (next !== drop) haptic();
              setDrop(next);
            }}
            onDrop={(e) => {
              if (!dragging.current || drop === null) return;
              e.preventDefault();
              onMove(dragging.current, drop);
              dragging.current = null;
              setDrop(null);
            }}
            onDragEnd={() => {
              dragging.current = null;
              setDrop(null);
            }}
            onContextMenu={(e) => menu(e, i)}
          >
            {drop === i && <span className="ws-drop" aria-hidden="true" />}
            <button type="button" className="ws-rail-btn" aria-label={`${one} ${i + 1}${s.skip ? ' (übersprungen)' : ''}`} aria-current={i === index ? 'true' : undefined} onClick={(e) => click(e, i)}>
              <span className="ws-rail-num">{i + 1}</span>
              <span className="ws-rail-thumb">
                {thumb(i)}
                {s.skip && <Icon name="eyeOff" className="ws-rail-skip" />}
              </span>
            </button>
            {/* Sichtbarer Weg ins Menü – auf Touch-Geräten gibt es keinen Rechtsklick. */}
            {editable && (
              <button type="button" className="ws-rail-more" aria-label={`Aktionen für ${one} ${i + 1}`} aria-haspopup="menu" title="Aktionen" onClick={(e) => menu(e, i)}>
                <Icon name="more" />
              </button>
            )}
            {drop === items.length && i === items.length - 1 && <span className="ws-drop is-end" aria-hidden="true" />}
          </li>
        ))}
      </ol>
      {editable && (
        <button type="button" className="ws-rail-add" onClick={() => onAdd(items.length - 1)} aria-label={`Neue ${one} am Ende`} title={`Neue ${one} am Ende`}>
          <Icon name="plus" />
        </button>
      )}
    </nav>
  );
}
