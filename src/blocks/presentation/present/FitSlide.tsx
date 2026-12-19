import { useLayoutEffect, useRef, useState } from 'react';
import { SlideView } from '../render/SlideView';
import { SLIDE_H, slideWidth, type Aspect, type SlideData, type Theme } from '../model';
import { hiddenAt } from './playback';

/** Folie, die die Breite ihres Containers füllt (Seitenverhältnis bleibt). */
export function FitSlide({ data, theme, aspect, step, mode = 'present', className }: { data: SlideData; theme: Theme; aspect: Aspect; step: number; mode?: 'present' | 'thumb'; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={`pp-fit${className ? ` ${className}` : ''}`} style={{ aspectRatio: `${slideWidth(aspect)} / ${SLIDE_H}` }}>
      {w > 0 && <SlideView data={data} theme={theme} aspect={aspect} width={w} mode={mode} hidden={hiddenAt(data, step)} />}
    </div>
  );
}
