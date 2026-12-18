/** Kleine Bedienelemente des Folien-Editors. */
import { createContext, useContext, useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import type { Deck, RichDoc, Slide, SlideData, SlideElement, Theme } from '../model';
import type { DeckRef } from '../ops';
import { Icon, type IconName } from '@/ui/Icon';

/** Gemeinsamer Zustand für Leiste, Fläche und Informationen. */
export interface PE {
  ref: DeckRef;
  deck: Deck;
  theme: Theme;
  slide: Slide;
  index: number;
  editable: boolean;
  mobile: boolean;
  selection: string[];
  selected: SlideElement[];
  setSelection: (ids: string[]) => void;
  setActive: (i: number | string) => void;
  editingId: string | null;
  startEdit: (id: string, char?: string) => void;
  editingChar: () => string | undefined;
  /** Schreibt den Text zurück und beendet die Bearbeitung. */
  finishEdit: (id: string, doc: RichDoc) => void;
  /** Beendet eine laufende Textbearbeitung (übernimmt den Text). */
  commitEdit: () => void;
  textEditor: Editor | null;
  setTextEditor: (e: Editor | null) => void;
  /** Elemente der aktiven Folie ändern (eine Transaktion). */
  patch: (ids: string[], fn: (el: SlideElement) => Partial<SlideElement>) => void;
  insertImage: (src: string) => void;
  /** Daten der aktiven Folie ändern (eine Transaktion). */
  updateSlide: (fn: (d: SlideData) => SlideData) => void;
}
export const PECtx = createContext<PE | null>(null);
export function usePE(): PE {
  const v = useContext(PECtx);
  if (!v) throw new Error('PECtx fehlt');
  return v;
}

/** Rendert neu, wenn sich der Zustand eines TipTap-Editors ändert (Auswahl, Marks). */
export function useEditorTick(editor: Editor | null) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!editor) return;
    editor.on('transaction', tick);
    editor.on('selectionUpdate', tick);
    return () => {
      editor.off('transaction', tick);
      editor.off('selectionUpdate', tick);
    };
  }, [editor]);
}

/** Verhindert, dass ein Klick auf Knöpfe den Fokus aus dem Textfeld nimmt. */
export const keepFocus = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() };

export function IconBtn({ icon, label, onClick, active, disabled, text, className = '', keep = true }: { icon?: IconName; label: string; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; active?: boolean; disabled?: boolean; text?: string; className?: string; keep?: boolean }) {
  return (
    <button type="button" className={`pe-btn${active ? ' is-active' : ''}${text ? ' has-text' : ''} ${className}`} aria-label={label} title={label} aria-pressed={active} disabled={disabled} onClick={onClick} {...(keep ? keepFocus : {})}>
      {icon && <Icon name={icon} />}
      {text && <span>{text}</span>}
    </button>
  );
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="pe-sec">
      {title && <h3 className="pe-sec-title">{title}</h3>}
      {children}
    </section>
  );
}

export function Row({ label, children, wide }: { label?: string; children: ReactNode; wide?: boolean }) {
  const id = useId();
  return (
    <div className={`pe-row${wide ? ' is-wide' : ''}`} role="group" aria-labelledby={label ? id : undefined}>
      {label && (
        <span id={id} className="pe-row-label">
          {label}
        </span>
      )}
      <div className="pe-row-body">{children}</div>
    </div>
  );
}

export function Seg<T extends string | number>({ value, options, onChange, label, disabled }: { value: T | undefined; options: { id: T; label?: string; icon?: IconName; title?: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div className="pe-seg" role="group" aria-label={label}>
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
    <label className={`pe-num ${className}`}>
      <span className="pe-num-label">{label}</span>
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
      {unit && <span className="pe-num-unit">{unit}</span>}
    </label>
  );
}

export function Slider({ label, value, onChange, min, max, step = 1, format }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; format?: (v: number) => string }) {
  const [live, setLive] = useState<number | null>(null);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const v = live ?? value;
  return (
    <div className="pe-slider">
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
      <span className="pe-slider-val">{format ? format(v) : v}</span>
    </div>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T | undefined; options: { id: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <select className="pe-select" aria-label={label} value={value === undefined ? '' : String(value)} disabled={disabled} onChange={(e) => onChange((typeof options[0]?.id === 'number' ? Number(e.target.value) : e.target.value) as T)}>
      {value === undefined && <option value="">–</option>}
      {options.map((o) => (
        <option key={String(o.id)} value={String(o.id)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
