/** Folienleiste: Vorschaubilder, Auswahl, Umsortieren, Kontextmenü. */
import { memo, useRef, useState } from 'react';
import { showContextMenu, CTX_SEP } from '@/ui/contextMenu';
import { Icon } from '@/ui/Icon';
import { createSlide, duplicateSlide, type Aspect, type LayoutId, type Slide, type Theme } from '../model';
import { deleteSlides, insertSlides, moveSlides } from '../ops';
import { updateSlidesAt } from './deckOps';
import { SlideView } from '../render/SlideView';
import { usePE, type PE } from './ui';

const Thumb = memo(function Thumb({ slide, theme, aspect, width }: { slide: Slide; theme: Theme; aspect: Aspect; width: number }) {
  return <SlideView data={slide.data} theme={theme} aspect={aspect} width={width} mode="thumb" />;
});

/** Layout für eine neue Folie nach der aktuellen: Titel/Abschnitt → „Titel und Inhalt“, sonst gleiches Layout. */
export function nextLayout(pe: PE): LayoutId {
  const l = pe.slide.data.layout;
  return l === 'title' || l === 'section' || l === 'blank' ? 'titleContent' : l;
}

export function newSlide(pe: PE, layout?: LayoutId, after = pe.index) {
  const s = createSlide(layout ?? nextLayout(pe), pe.deck.aspect);
  if (insertSlides(pe.ref, after + 1, [s])) pe.setActive(s.id);
  return s;
}

export function SlideRail({ railSel, setRailSel }: { railSel: string[]; setRailSel: (ids: string[]) => void }) {
  const pe = usePE();
  const { deck, theme, index, editable, mobile } = pe;
  const slides = deck.slides;
  const sel = new Set(railSel.length ? railSel : [pe.slide.id]);
  const anchor = useRef(index);
  const dragging = useRef<number[] | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const width = mobile ? 112 : 156;

  const indicesOf = (ids: Set<string>) => slides.flatMap((s, i) => (ids.has(s.id) ? [i] : []));

  const duplicate = (ids: Set<string>) => {
    const idx = indicesOf(ids);
    if (!idx.length) return;
    const copies = idx.map((i) => duplicateSlide(slides[i]));
    if (insertSlides(pe.ref, idx[idx.length - 1] + 1, copies)) {
      pe.setActive(copies[0].id);
      setRailSel(copies.map((c) => c.id));
    }
  };
  const remove = (ids: Set<string>) => {
    const idx = indicesOf(ids);
    if (!idx.length || idx.length >= slides.length) return;
    deleteSlides(pe.ref, idx);
    setRailSel([]);
  };
  const toggleSkip = (ids: Set<string>) => {
    const idx = indicesOf(ids);
    const skip = !idx.every((i) => slides[i].data.skip);
    updateSlidesAt(pe.ref, idx, (d) => ({ ...d, skip }));
  };

  const click = (e: React.MouseEvent, i: number) => {
    const id = slides[i].id;
    if (e.shiftKey) {
      const [a, b] = [Math.min(anchor.current, i), Math.max(anchor.current, i)];
      setRailSel(slides.slice(a, b + 1).map((s) => s.id));
    } else if (e.metaKey || e.ctrlKey) {
      const next = new Set(sel);
      if (next.has(id) && next.size > 1) next.delete(id);
      else next.add(id);
      setRailSel([...next]);
      anchor.current = i;
    } else {
      setRailSel([id]);
      anchor.current = i;
    }
    pe.setActive(i);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea')) return;
    const k = e.key;
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const n = Math.max(0, Math.min(slides.length - 1, index + (k === 'ArrowDown' ? 1 : -1)));
      if (e.shiftKey) {
        const [a, b] = [Math.min(anchor.current, n), Math.max(anchor.current, n)];
        setRailSel(slides.slice(a, b + 1).map((s) => s.id));
      } else {
        setRailSel([slides[n].id]);
        anchor.current = n;
      }
      pe.setActive(n);
    } else if (editable && k === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      newSlide(pe);
    } else if (editable && (k === 'Backspace' || k === 'Delete')) {
      e.preventDefault();
      e.stopPropagation();
      remove(sel);
    }
  };

  const onContext = (e: React.MouseEvent, i: number) => {
    if (!editable) return;
    const ids = sel.has(slides[i].id) ? new Set(sel) : new Set([slides[i].id]);
    if (!sel.has(slides[i].id)) {
      setRailSel([slides[i].id]);
      pe.setActive(i);
    }
    const all = indicesOf(ids).every((k) => slides[k].data.skip);
    showContextMenu(e, [
      { label: 'Neue Folie danach', action: () => newSlide(pe, undefined, Math.max(...indicesOf(ids))) },
      { label: 'Duplizieren', action: () => duplicate(ids) },
      { label: all ? 'Nicht überspringen' : 'Überspringen', action: () => toggleSkip(ids) },
      CTX_SEP,
      { label: 'Löschen', shortcut: '⌫', danger: true, disabled: ids.size >= slides.length, action: () => remove(ids) },
    ]);
  };

  return (
    <nav className="pe-rail" aria-label="Folien" onKeyDown={onKeyDown} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}>
      <ol className="pe-rail-list">
        {slides.map((s, i) => (
          <li
            key={s.id}
            className={`pe-rail-item${i === index ? ' is-active' : ''}${sel.has(s.id) ? ' is-sel' : ''}${s.data.skip ? ' is-skip' : ''}`}
            draggable={editable && !mobile}
            onDragStart={(e) => {
              const idx = sel.has(s.id) ? indicesOf(sel) : [i];
              dragging.current = idx;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-pe-slides', JSON.stringify(idx));
            }}
            onDragOver={(e) => {
              if (!dragging.current) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setDrop(e.clientY < r.top + r.height / 2 ? i : i + 1);
            }}
            onDrop={(e) => {
              if (!dragging.current || drop === null) return;
              e.preventDefault();
              moveSlides(pe.ref, dragging.current, drop);
              dragging.current = null;
              setDrop(null);
            }}
            onDragEnd={() => {
              dragging.current = null;
              setDrop(null);
            }}
          >
            {drop === i && <span className="pe-drop" aria-hidden="true" />}
            <button type="button" className="pe-rail-btn" aria-label={`Folie ${i + 1}${s.data.skip ? ' (übersprungen)' : ''}`} aria-current={i === index ? 'true' : undefined} onClick={(e) => click(e, i)} onContextMenu={(e) => onContext(e, i)}>
              <span className="pe-rail-num">{i + 1}</span>
              <span className="pe-rail-thumb">
                <Thumb slide={s} theme={theme} aspect={deck.aspect} width={width} />
                {s.data.skip && <Icon name="eyeOff" className="pe-rail-skip" />}
              </span>
            </button>
            {drop === slides.length && i === slides.length - 1 && <span className="pe-drop is-end" aria-hidden="true" />}
          </li>
        ))}
      </ol>
      {editable && (
        <button type="button" className="pe-rail-add" onClick={() => newSlide(pe)} aria-label="Neue Folie" title="Neue Folie (Enter)">
          <Icon name="plus" />
        </button>
      )}
    </nav>
  );
}

export { duplicateSlide };
