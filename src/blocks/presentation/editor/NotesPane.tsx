/** Referentennotizen unter der Arbeitsfläche. */
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/Icon';
import { updateSlide } from '../ops';
import { usePE } from './ui';

export function NotesPane({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const pe = usePE();
  const { slide, index, editable, ref } = pe;
  const [text, setText] = useState(slide.data.notes);
  const [focused, setFocused] = useState(false);
  const timer = useRef<number>();
  const pending = useRef<{ index: number; text: string } | null>(null);

  const flush = () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) updateSlide(ref, p.index, (d) => ({ ...d, notes: p.text }));
  };
  // Folienwechsel: offene Eingabe sichern, Text der neuen Folie laden.
  useEffect(() => {
    setText(slide.data.notes);
    return flush;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slide.id]);
  // Änderungen von außen (Sync, Rückgängig) übernehmen, solange nicht getippt wird.
  useEffect(() => {
    if (!focused && !pending.current) setText(slide.data.notes);
  }, [slide.data.notes, focused]);

  return (
    <div className={`pe-notes${open ? ' is-open' : ''}`}>
      <button type="button" className="pe-notes-head" onClick={onToggle} aria-expanded={open} aria-controls="pe-notes-text">
        <Icon name="chevron" className="pe-notes-chev" />
        <span>Referentennotizen</span>
      </button>
      {open && (
        <textarea
          id="pe-notes-text"
          className="pe-notes-text"
          value={text}
          readOnly={!editable}
          placeholder="Notizen für diese Folie – nur du siehst sie in der Referentenansicht."
          aria-label="Referentennotizen"
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            flush();
          }}
          onChange={(e) => {
            setText(e.target.value);
            pending.current = { index, text: e.target.value };
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(flush, 800);
          }}
        />
      )}
    </div>
  );
}
