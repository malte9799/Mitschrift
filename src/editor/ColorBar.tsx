import { useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Icon } from '@/ui/Icon';
import { GRADIENTS, HIGHLIGHTS, MORE_HIGHLIGHTS, TEXT_COLORS, colorOf, highlightOf, sameColor, setTextColor, toggleHighlight, type Swatch } from './highlight';

const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** Farbwahl in der Toolbar selbst: eckige Felder markieren, runde färben die Schrift. */
export function ColorBar({ editor, back }: { editor: Editor; back: () => void }) {
  const [more, setMore] = useState<'marker' | 'text' | null>(null);
  const marked = highlightOf(editor);
  const color = colorOf(editor);

  const swatches = (list: Swatch[], kind: 'marker' | 'text') =>
    list.map((s) => {
      const label = kind === 'marker' ? `${s.label} markieren` : `Textfarbe ${s.label}`;
      const active = sameColor(kind === 'marker' ? marked : color, s.value);
      return (
        <button
          key={s.value}
          type="button"
          className={`c-swatch${kind === 'text' ? ' is-round' : ''}${active ? ' active' : ''}`}
          style={{ background: s.swatch }}
          aria-label={label}
          title={label}
          onMouseDown={keepFocus}
          onClick={() => (kind === 'marker' ? toggleHighlight(editor, s.value) : setTextColor(editor, active ? null : s.value))}
        />
      );
    });

  const moreButton = (kind: 'marker' | 'text') => {
    const label = kind === 'marker' ? 'Weitere Markerfarben' : 'Weitere Textfarben';
    return (
      <button
        type="button"
        className={`c-swatch is-more${kind === 'text' ? ' is-round' : ''}`}
        aria-label={label}
        aria-expanded={more === kind}
        title={label}
        onMouseDown={keepFocus}
        onClick={() => setMore(more === kind ? null : kind)}
      >
        <Icon name="chevron" />
      </button>
    );
  };

  return (
    <>
      <button type="button" className="is-chevron is-back" aria-label="Zurück" title="Zurück" onMouseDown={keepFocus} onClick={back}>
        <Icon name="chevron" />
      </button>
      <button
        type="button"
        className="c-swatch is-round is-none"
        aria-label="Farben entfernen"
        title="Farben entfernen"
        onMouseDown={keepFocus}
        onClick={() => {
          toggleHighlight(editor, null);
          setTextColor(editor, null);
        }}
      />
      <span className="c-editor-toolbar-sep" />
      {swatches(HIGHLIGHTS, 'marker')}
      {moreButton('marker')}
      <span className="c-editor-toolbar-sep" />
      {swatches(GRADIENTS, 'text')}
      {moreButton('text')}
      {more && (
        <div className="c-toolbar-panel is-swatches">
          {swatches(more === 'marker' ? MORE_HIGHLIGHTS : TEXT_COLORS, more)}
          <label className={`c-swatch is-custom${more === 'text' ? ' is-round' : ''}`} title="Eigene Farbe">
            <Icon name="plus" />
            <input
              type="color"
              aria-label="Eigene Farbe"
              onChange={(e) => {
                if (more === 'text') return setTextColor(editor, e.target.value);
                const n = parseInt(e.target.value.slice(1), 16);
                toggleHighlight(editor, `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, 0.38)`);
              }}
            />
          </label>
        </div>
      )}
    </>
  );
}
