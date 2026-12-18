/** Auswahl eines Folien-Layouts mit kleinen Vorschauen. */
import { memo, useMemo } from 'react';
import { LAYOUTS, createSlide, type Aspect, type LayoutId, type Theme } from '../model';
import { SlideView } from '../render/SlideView';

const TEXTS: Record<number, string> = { 0: 'Titel', 1: 'Text', 2: 'Text' };

const Mini = memo(function Mini({ layout, theme, aspect, width }: { layout: LayoutId; theme: Theme; aspect: Aspect; width: number }) {
  const data = useMemo(() => createSlide(layout, aspect, TEXTS).data, [layout, aspect]);
  return <SlideView data={data} theme={theme} aspect={aspect} width={width} mode="thumb" />;
});

export function LayoutGrid({ theme, aspect, current, onPick, width = 96 }: { theme: Theme; aspect: Aspect; current?: LayoutId; onPick: (l: LayoutId) => void; width?: number }) {
  return (
    <div className="pe-layouts" role="listbox" aria-label="Layouts">
      {LAYOUTS.map((l) => (
        <button key={l.id} type="button" role="option" aria-selected={current === l.id} className={`pe-layout${current === l.id ? ' is-active' : ''}`} title={l.label} aria-label={l.label} onClick={() => onPick(l.id)} onMouseDown={(e) => e.preventDefault()}>
          <Mini layout={l.id} theme={theme} aspect={aspect} width={width} />
          <span>{l.label}</span>
        </button>
      ))}
    </div>
  );
}
