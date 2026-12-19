/** Kleine Bedienelemente, die Folien- und Handschrift-Editor teilen (Präfix ws-, Stil in styles/workspace.css). */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/ui/Icon';

/** Verhindert, dass ein Klick auf Knöpfe den Fokus aus dem Textfeld nimmt. */
export const keepFocus = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() };

export function IconBtn({ icon, label, onClick, active, disabled, text, className = '', keep = true }: { icon?: IconName; label: string; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; active?: boolean; disabled?: boolean; text?: string; className?: string; keep?: boolean }) {
  return (
    <button type="button" className={`ws-btn${active ? ' is-active' : ''}${text ? ' has-text' : ''} ${className}`} aria-label={label} title={label} aria-pressed={active} disabled={disabled} onClick={onClick} {...(keep ? keepFocus : {})}>
      {icon && <Icon name={icon} />}
      {text && <span>{text}</span>}
    </button>
  );
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="ws-sec">
      {title && <h3 className="ws-sec-title">{title}</h3>}
      {children}
    </section>
  );
}

export function Row({ label, children, wide }: { label?: string; children: ReactNode; wide?: boolean }) {
  const id = useId();
  return (
    <div className={`ws-row${wide ? ' is-wide' : ''}`} role="group" aria-labelledby={label ? id : undefined}>
      {label && (
        <span id={id} className="ws-row-label">
          {label}
        </span>
      )}
      <div className="ws-row-body">{children}</div>
    </div>
  );
}

export function Seg<T extends string | number>({ value, options, onChange, label, disabled }: { value: T | undefined; options: { id: T; label?: string; icon?: IconName; title?: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div className="ws-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.id)} type="button" disabled={disabled} className={value === o.id ? 'is-active' : ''} aria-pressed={value === o.id} title={o.title ?? o.label ?? label} aria-label={o.title ?? o.label ?? String(o.id)} onClick={() => onChange(o.id)} {...keepFocus}>
          {o.icon ? <Icon name={o.icon} /> : o.label}
        </button>
      ))}
    </div>
  );
}

export function NumField({ label, value, onChange, step = 1, min, max, unit, disabled, mixed, decimals = 0, className = '' }: { label: string; value: number | undefined; onChange: (v: number) => void; step?: number; min?: number; max?: number; unit?: string; disabled?: boolean; mixed?: boolean; decimals?: number; className?: string }) {
  const fmt = (v: number | undefined) => (v === undefined || mixed ? '' : String(Math.round(v * 10 ** decimals) / 10 ** decimals));
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? fmt(value);
  const done = () => {
    if (draft === null) return;
    const n = Number(draft.replace(',', '.'));
    setDraft(null);
    if (Number.isFinite(n) && draft.trim() !== '') onChange(min !== undefined || max !== undefined ? Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n)) : n);
  };
  return (
    <label className={`ws-num ${className}`}>
      <span className="ws-num-label">{label}</span>
      <input
        type="text"
        inputMode="decimal"
        value={shown}
        placeholder={mixed ? '–' : undefined}
        disabled={disabled}
        aria-label={label}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            done();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = Number((draft ?? fmt(value)).replace(',', '.')) || 0;
            const n = base + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
            setDraft(null);
            onChange(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n)));
          }
        }}
      />
      {unit && <span className="ws-num-unit">{unit}</span>}
    </label>
  );
}

export function Slider({ label, value, onChange, min, max, step = 1, format }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; format?: (v: number) => string }) {
  const [live, setLive] = useState<number | null>(null);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const v = live ?? value;
  return (
    <div className="ws-slider">
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={v}
        onChange={(e) => {
          const n = Number(e.target.value);
          setLive(n);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => {
            onChange(n);
            setLive(null);
          }, 120);
        }}
      />
      <span className="ws-slider-val">{format ? format(v) : v}</span>
    </div>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T | undefined; options: { id: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <select className="ws-select" aria-label={label} value={value === undefined ? '' : String(value)} disabled={disabled} onChange={(e) => onChange((typeof options[0]?.id === 'number' ? Number(e.target.value) : e.target.value) as T)}>
      {value === undefined && <option value="">–</option>}
      {options.map((o) => (
        <option key={String(o.id)} value={String(o.id)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
