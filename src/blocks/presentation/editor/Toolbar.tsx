/** Werkzeugleiste oben. */
import { useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { Icon } from '@/ui/Icon';
import { pickImage } from '@/editor/image/files';
import { SHAPES, createShapeElement, createTextElement, type ShapeKind } from '../model';
import { addElements } from '../ops';
import { LayoutGrid } from './LayoutGrid';
import { newSlide } from './SlideRail';
import { IconBtn, usePE } from './ui';

const SHAPE_ICON = { rect: 'shapeRect', roundRect: 'shapeRect', ellipse: 'shapeEllipse', line: 'shapeLine' } as const;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** `embedded`: in der Notizseite – Zoom, Informationen und Präsentieren liegen dort in der App-Leiste. */
export function Toolbar({ zoom, setZoom, inspectorOpen, toggleInspector, onPresent, onClose, title, embedded }: { zoom: number; setZoom: (z: number) => void; inspectorOpen: boolean; toggleInspector: () => void; onPresent: (from: number, presenter?: boolean) => void; onClose?: () => void; title?: string; embedded?: boolean }) {
  const pe = usePE();
  const { editable, mobile, index, deck } = pe;
  const [menu, setMenu] = useState<{ kind: 'layout' | 'shape' | 'zoom' | 'present'; el: HTMLElement } | null>(null);
  const open = (kind: 'layout' | 'shape' | 'zoom' | 'present') => (e: React.MouseEvent<HTMLElement>) => setMenu(menu?.kind === kind ? null : { kind, el: e.currentTarget });
  const editor = pe.ref.editor;

  const addText = () => {
    const el = createTextElement(deck.aspect);
    addElements(pe.ref, index, [el]);
    pe.setSelection([el.id]);
    pe.startEdit(el.id);
  };
  const addShape = (k: ShapeKind) => {
    const el = createShapeElement(k, deck.aspect);
    addElements(pe.ref, index, [el]);
    pe.setSelection([el.id]);
    setMenu(null);
  };
  const clamp = (z: number) => Math.max(0.5, Math.min(2, z));

  return (
    <div className={`pe-toolbar${embedded ? ' is-embedded' : ''}`} role="toolbar" aria-label="Werkzeuge">
      {title !== undefined && <strong className="pe-tb-title">{title || 'Präsentation'}</strong>}
      {editable && (
        <>
          <div className="pe-tb-group">
            <button type="button" className="pe-btn has-text" onClick={() => newSlide(pe)} aria-label="Neue Folie" title="Neue Folie">
              <Icon name="plus" />
              {!mobile && <span>Folie</span>}
            </button>
            <button type="button" className="pe-btn pe-btn-narrow" onClick={open('layout')} aria-label="Layout der neuen Folie wählen" aria-haspopup="dialog" title="Layout wählen">
              <Icon name="chevron" />
            </button>
          </div>
          <span className="pe-tb-sep" />
          <div className="pe-tb-group">
            <IconBtn icon="shapeText" label="Textfeld einfügen" onClick={addText} text={mobile ? undefined : 'Text'} />
            <button type="button" className="pe-btn has-text" onClick={open('shape')} aria-label="Form einfügen" aria-haspopup="dialog" title="Form einfügen">
              <Icon name="shapeRect" />
              {!mobile && <span>Form</span>}
            </button>
            <IconBtn icon="image" label="Bild einfügen" onClick={() => pickImage((src) => pe.insertImage(src))} text={mobile ? undefined : 'Bild'} />
          </div>
          {!mobile && !embedded && (
            <>
              <span className="pe-tb-sep" />
              <div className="pe-tb-group">
                <IconBtn icon="undo" label="Rückgängig" onClick={() => editor.commands.undo()} disabled={!editor.can().undo()} />
                <IconBtn icon="redo" label="Wiederholen" onClick={() => editor.commands.redo()} disabled={!editor.can().redo()} />
              </div>
            </>
          )}
        </>
      )}
      {mobile && editable && !embedded && <IconBtn icon="undo" label="Rückgängig" onClick={() => editor.commands.undo()} disabled={!editor.can().undo()} />}
      <span className="pe-tb-spacer" />
      {!mobile && !embedded && (
        <div className="pe-tb-group">
          <IconBtn icon="zoomOut" label="Verkleinern" onClick={() => setZoom(clamp(zoom / 1.25))} />
          <button type="button" className="pe-btn has-text pe-zoom" onClick={open('zoom')} aria-label="Zoom" aria-haspopup="dialog" title="Zoom">
            <span>{Math.round(zoom * 100)} %</span>
          </button>
          <IconBtn icon="zoomIn" label="Vergrößern" onClick={() => setZoom(clamp(zoom * 1.25))} />
        </div>
      )}
      {editable && !embedded && <IconBtn icon="panelRight" label={inspectorOpen ? 'Informationen ausblenden' : 'Informationen einblenden'} active={inspectorOpen} onClick={toggleInspector} />}
      {!embedded && <div className="pe-tb-group pe-present">
        <button type="button" className="pe-btn pe-primary has-text" onClick={() => onPresent(0)} aria-label="Präsentieren ab Anfang" title="Präsentieren (ab Anfang)">
          <Icon name="play" />
          {!mobile && <span>Präsentieren</span>}
        </button>
        <button type="button" className="pe-btn pe-primary pe-btn-narrow" onClick={open('present')} aria-label="Weitere Präsentationsoptionen" aria-haspopup="menu" title="Weitere Optionen">
          <Icon name="chevron" />
        </button>
      </div>}
      {onClose && (
        <button type="button" className="pe-btn has-text pe-done" onClick={onClose} aria-label="Fertig, Fenster schließen" title="Fertig">
          <span>Fertig</span>
        </button>
      )}

      {menu?.kind === 'layout' && (
        <Popover anchor={menu.el} onClose={() => setMenu(null)} className="pe-layoutpop" label="Layout der neuen Folie">
          <LayoutGrid theme={pe.theme} aspect={deck.aspect} onPick={(l) => { setMenu(null); newSlide(pe, l); }} />
        </Popover>
      )}
      {menu?.kind === 'shape' && (
        <Popover anchor={menu.el} onClose={() => setMenu(null)} label="Form einfügen">
          <div className="b-pop-list">
            {SHAPES.map((s) => (
              <button key={s.id} type="button" className="b-pop-item" onClick={() => addShape(s.id)}>
                <Icon name={(SHAPE_ICON as unknown as Record<string, 'shapeRect'>)[s.id] ?? 'shapeRect'} className="b-pop-icon" /> {s.label}
              </button>
            ))}
          </div>
        </Popover>
      )}
      {menu?.kind === 'zoom' && (
        <Popover anchor={menu.el} onClose={() => setMenu(null)} role="menu" label="Zoom">
          <div className="b-pop-list">
            {ZOOMS.map((z) => (
              <button key={z} type="button" className={`b-pop-item${Math.abs(zoom - z) < 0.01 ? ' is-active' : ''}`} onClick={() => { setZoom(z); setMenu(null); }}>
                {z === 1 ? 'Einpassen (100 %)' : `${z * 100} %`}
              </button>
            ))}
          </div>
        </Popover>
      )}
      {menu?.kind === 'present' && (
        <Popover anchor={menu.el} onClose={() => setMenu(null)} align="end" role="menu" label="Präsentieren">
          <div className="b-pop-list">
            <button type="button" className="b-pop-item" onClick={() => { setMenu(null); onPresent(0); }}>
              <Icon name="play" className="b-pop-icon" /> Ab Anfang
            </button>
            <button type="button" className="b-pop-item" onClick={() => { setMenu(null); onPresent(index); }}>
              <Icon name="play" className="b-pop-icon" /> Ab dieser Folie
            </button>
            <button type="button" className="b-pop-item" onClick={() => { setMenu(null); onPresent(index, true); }}>
              <Icon name="laptop" className="b-pop-icon" /> Mit Referentenansicht
            </button>
          </div>
        </Popover>
      )}
    </div>
  );
}
