/** Referentennotizen unter der Arbeitsfläche. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '@/ui/Icon';
import { readDeck, updateSlide } from '../ops';
import { usePE } from './ui';

export function NotesPane({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const pe = usePE();
  const { slide, editable, ref } = pe;
  const [text, setText] = useState(slide.data.notes);
  const [focused, setFocused] = useState(false);
  const timer = useRef<number>();
  const pending = useRef<{ slideId: string; text: string } | null>(null);

  const flush = () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    // Über die ID: Bis hierhin kann die Folie verschoben sein (Sync, Seitenleiste).
    const i = p ? (readDeck(ref)?.slides.findIndex((s) => s.id === p.slideId) ?? -1) : -1;
    if (p && i >= 0) updateSlide(ref, i, (d) => ({ ...d, notes: p.text }));
  };
  // Fenster schließen oder wechseln: offene Eingabe sichern, bevor die Notiz gespeichert wird (daher `capture`).
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const now = () => flushRef.current();
    window.addEventListener('pagehide', now, true);
    document.addEventListener('visibilitychange', now, true);
    return () => {
      window.removeEventListener('pagehide', now, true);
      document.removeEventListener('visibilitychange', now, true);
    };
  }, []);
  // Folienwechsel: offene Eingabe sichern, Text der neuen Folie laden. Layout-Effekt, damit es auch beim Schließen der Notiz vor deren Speichern läuft.
  useLayoutEffect(() => {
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
            pending.current = { slideId: slide.id, text: e.target.value };
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(flush, 800);
          }}
        />
      )}
    </div>
  );
}
