/** Farbwähler: Themenfarben, Neutrale, eigene Farbe. */
import { useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { resolveColor, type ColorRef, type Theme } from '../model';
import { keepFocus } from './ui';

const THEME_KEYS: { key: string; label: string }[] = [
  { key: 'theme:text', label: 'Text' },
  { key: 'theme:soft', label: 'Dezent' },
  { key: 'theme:accent', label: 'Akzent' },
  { key: 'theme:bg', label: 'Hintergrund' },
  { key: 'theme:c1', label: 'Farbe 1' },
  { key: 'theme:c2', label: 'Farbe 2' },
  { key: 'theme:c3', label: 'Farbe 3' },
  { key: 'theme:c4', label: 'Farbe 4' },
  { key: 'theme:c5', label: 'Farbe 5' },
  { key: 'theme:c6', label: 'Farbe 6' },
];
const NEUTRALS = ['#000000', '#3A3A3C', '#6B6B70', '#A1A1AA', '#D4D4D8', '#FFFFFF'];

const toHex = (c: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#5B5BD6');

export function ColorButton({ value, onChange, theme, label, allowNone = false, resolved = false }: { value: ColorRef | undefined; onChange: (c: ColorRef) => void; theme: Theme; label: string; allowNone?: boolean; /** Werte als feste Farbe speichern (Textmarkierung) statt als Themenverweis. */ resolved?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const none = !value || value === 'none';
  const pick = (c: ColorRef) => onChange(resolved && c.startsWith('theme:') ? resolveColor(c, theme) : c);
  return (
    <>
      <button type="button" className={`pe-color${none ? ' is-none' : ''}`} aria-label={label} title={label} aria-haspopup="dialog" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)} {...keepFocus}>
        <span className="pe-color-chip" style={{ background: none ? undefined : resolveColor(value, theme) }} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} className="pe-colorpop" label={label}>
          <div onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault(); }}>
            <div className="b-pop-label">Themenfarben</div>
            <div className="pe-swatches">
              {THEME_KEYS.map((t) => (
                <button key={t.key} type="button" className={`pe-swatch${value === t.key ? ' is-active' : ''}`} title={t.label} aria-label={t.label} style={{ background: resolveColor(t.key, theme) }} onClick={() => pick(t.key)} />
              ))}
            </div>
            <div className="b-pop-label">Neutral</div>
            <div className="pe-swatches">
              {NEUTRALS.map((c) => (
                <button key={c} type="button" className={`pe-swatch${value?.toLowerCase() === c.toLowerCase() ? ' is-active' : ''}`} title={c} aria-label={c} style={{ background: c }} onClick={() => pick(c)} />
              ))}
            </div>
            <div className="pe-color-custom">
              <label>
                <span>Eigene Farbe</span>
                <input type="color" aria-label="Eigene Farbe" value={toHex(resolveColor(value, theme))} onChange={(e) => onChange(e.target.value.toUpperCase())} />
              </label>
              {allowNone && (
                <button type="button" className="pe-linkbtn" onClick={() => { onChange('none'); setAnchor(null); }}>
                  Keine
                </button>
              )}
            </div>
          </div>
        </Popover>
      )}
    </>
  );
}
