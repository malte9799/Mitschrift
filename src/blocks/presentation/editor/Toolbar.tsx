/** Werkzeugleiste oben. */
import { useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { Icon } from '@/ui/Icon';
import { pickImage } from '@/editor/image/files';
import { SHAPES, createShapeElement, createTextElement, type ShapeKind } from '../model';
import { addElements } from '../ops';
import { LayoutGrid } from './LayoutGrid';
import { newSlide } from './SlideRail';
import type { CanvasHistory } from '@/blocks/workspace/history';
import { HistoryButtons, WindowTools, type WindowToolsProps } from '@/blocks/workspace/bar';
import { IconBtn, usePE } from './ui';

const SHAPE_ICON = { rect: 'shapeRect', roundRect: 'shapeRect', ellipse: 'shapeEllipse', line: 'shapeLine' } as const;

/** `window`: nur im Vollfenster aus einer Textnotiz – in der Notizseite liegen Titel, Zoom, Informationen und Präsentieren in der App-Leiste. */
export function Toolbar({ history, window: win }: { history: CanvasHistory; window?: { title: string } & Omit<WindowToolsProps, 'mobile'> }) {
  const pe = usePE();
  const { editable, mobile, index, deck } = pe;
  const [menu, setMenu] = useState<{ kind: 'layout' | 'shape'; el: HTMLElement } | null>(null);
  const open = (kind: 'layout' | 'shape') => (e: React.MouseEvent<HTMLElement>) => setMenu(menu?.kind === kind ? null : { kind, el: e.currentTarget });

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

  return (
    <div className={`ws-toolbar${win ? '' : ' is-embedded'}`} role="toolbar" aria-label="Werkzeuge">
      {win && !mobile && <strong className="ws-tb-title">{win.title}</strong>}
      {editable && (
        <div className="ws-tb-tools">
          <div className="ws-tb-group">
            <button type="button" className="ws-btn has-text" onClick={() => newSlide(pe)} aria-label="Neue Folie" title="Neue Folie">
              <Icon name="plus" />
              {!mobile && <span>Folie</span>}
            </button>
            <button type="button" className="ws-btn ws-btn-narrow" onClick={open('layout')} aria-label="Layout der neuen Folie wählen" aria-haspopup="dialog" title="Layout wählen">
              <Icon name="chevron" />
            </button>
          </div>
          <span className="ws-tb-sep" />
          <div className="ws-tb-group">
            <IconBtn icon="shapeText" label="Textfeld einfügen" onClick={addText} text={mobile ? undefined : 'Text'} />
            <button type="button" className="ws-btn has-text" onClick={open('shape')} aria-label="Form einfügen" aria-haspopup="dialog" title="Form einfügen">
              <Icon name="shapeRect" />
              {!mobile && <span>Form</span>}
            </button>
            <IconBtn icon="image" label="Bild einfügen" onClick={() => pickImage((src) => pe.insertImage(src))} text={mobile ? undefined : 'Bild'} />
          </div>
          <span className="ws-tb-sep" />
          <HistoryButtons history={history} />
        </div>
      )}
      {win && <WindowTools {...win} mobile={mobile} />}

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
    </div>
  );
}
