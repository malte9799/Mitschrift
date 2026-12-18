/** Rechte Seitenleiste mit Reitern. */
import { useRef } from 'react';
import { AnimateTab } from './AnimateTab';
import { ArrangeTab } from './ArrangeTab';
import { FormatTab } from './FormatTab';
import { SlideTab, ThemeTab } from './SlideTab';

export type InspectorTab = 'format' | 'arrange' | 'animate' | 'slide' | 'theme';
const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'format', label: 'Format' },
  { id: 'arrange', label: 'Anordnen' },
  { id: 'animate', label: 'Animieren' },
  { id: 'slide', label: 'Folie' },
  { id: 'theme', label: 'Thema' },
];

export function Inspector({ tab, setTab }: { tab: InspectorTab; setTab: (t: InspectorTab) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const n = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
      setTab(n.id);
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab="${n.id}"]`)?.focus());
    }
  };
  return (
    <aside className="pe-inspector" aria-label="Informationen">
      <div className="pe-tabs" role="tablist" aria-label="Bereiche" ref={list} onKeyDown={onKey}>
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`pe-tab-${t.id}`} data-tab={t.id} aria-selected={tab === t.id} aria-controls="pe-tabpanel" tabIndex={tab === t.id ? 0 : -1} className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="pe-tabpanel" id="pe-tabpanel" role="tabpanel" aria-labelledby={`pe-tab-${tab}`}>
        {tab === 'format' && <FormatTab />}
        {tab === 'arrange' && <ArrangeTab />}
        {tab === 'animate' && <AnimateTab />}
        {tab === 'slide' && <SlideTab />}
        {tab === 'theme' && <ThemeTab />}
      </div>
    </aside>
  );
}
