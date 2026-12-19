/** Reiter der Informationen-Leiste (rechts bzw. als Blatt am Handy). */
import { useId, useRef, type ReactNode } from 'react';

export interface InspectorTabDef<T extends string> {
  id: T;
  label: string;
}

export function InspectorTabs<T extends string>({ tabs, tab, setTab, children }: { tabs: InspectorTabDef<T>[]; tab: T; setTab: (t: T) => void; children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  // Zwei Editoren nebeneinander (geteilte Ansicht) dürfen sich keine IDs teilen.
  const uid = useId();
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === tab);
    const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    setTab(n.id);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tab="${n.id}"]`)?.focus());
  };
  return (
    <aside className="ws-inspector" aria-label="Informationen">
      <div className="ws-tabs" role="tablist" aria-label="Bereiche" ref={list} onKeyDown={onKey}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`${uid}-${t.id}`} data-tab={t.id} aria-selected={tab === t.id} aria-controls={`${uid}-panel`} tabIndex={tab === t.id ? 0 : -1} className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="ws-tabpanel" id={`${uid}-panel`} role="tabpanel" aria-labelledby={`${uid}-${tab}`}>
        {children}
      </div>
    </aside>
  );
}
