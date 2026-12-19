/** Gemeinsame Teile der Werkzeugleisten von Folien- und Handschrift-Editor. */
import { useState } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { Icon } from '@/ui/Icon';
import { formatShortcut } from '@/ui/shortcut';
import { CANVAS_ZOOM_STEPS, useCanvasZoom, type CanvasZoom } from '@/app/docZoom';
import type { CanvasHistory } from './history';
import { IconBtn } from './ui';

/** Rückgängig/Wiederholen – immer sichtbar, weil iPad und Handy kein ⌘Z haben. */
export function HistoryButtons({ history }: { history: CanvasHistory }) {
  return (
    <div className="ws-tb-group">
      <IconBtn icon="undo" label={`Rückgängig (${formatShortcut('⌘Z')})`} onClick={history.undo} disabled={!history.canUndo} />
      <IconBtn icon="redo" label={`Wiederholen (${formatShortcut('⇧⌘Z')})`} onClick={history.redo} disabled={!history.canRedo} />
    </div>
  );
}

export interface WindowToolsProps {
  mobile: boolean;
  zoom: CanvasZoom;
  inspectorOpen: boolean;
  /** Nicht gesetzt: nur lesen, keine Informationen. */
  toggleInspector?: () => void;
  onPresent: (from: 'start' | 'current', presenter?: boolean) => void;
  /** Pfeil mit „Ab dieser …“ und Referentenansicht (nur Präsentationen). */
  presentMenu?: boolean;
  onClose?: () => void;
}

/**
 * Rechte Seite der Leiste im Vollfenster aus einer Textnotiz: Zoom, Informationen, Präsentieren, Fertig.
 * In der Notizseite liegt das alles in der oberen App-Zeile.
 */
export function WindowTools({ mobile, zoom, inspectorOpen, toggleInspector, onPresent, presentMenu = true, onClose }: WindowToolsProps) {
  const z = useCanvasZoom(zoom);
  const [menu, setMenu] = useState<{ kind: 'zoom' | 'present'; el: HTMLElement } | null>(null);
  const open = (kind: 'zoom' | 'present') => (e: React.MouseEvent<HTMLElement>) => setMenu(menu?.kind === kind ? null : { kind, el: e.currentTarget });
  const close = () => setMenu(null);
  return (
    <>
      <span className="ws-tb-spacer" />
      {!mobile && (
        <div className="ws-tb-group">
          <button type="button" className="ws-btn has-text ws-zoom" onClick={open('zoom')} aria-label="Zoom" aria-haspopup="menu" title={`Zoom (${formatShortcut('⌘+')} / ${formatShortcut('⌘−')})`}>
            <span>{Math.round(z * 100)} %</span>
          </button>
        </div>
      )}
      {toggleInspector && <IconBtn icon={mobile ? 'sliders' : 'panelRight'} label={inspectorOpen ? 'Informationen ausblenden' : 'Informationen einblenden'} active={inspectorOpen} onClick={toggleInspector} />}
      <div className="ws-tb-group ws-present">
        <button type="button" className={`ws-btn ws-primary has-text${presentMenu ? '' : ' is-single'}`} onClick={() => onPresent(presentMenu ? 'start' : 'current')} aria-label="Präsentieren" title="Präsentieren">
          <Icon name="play" />
          {!mobile && <span>Präsentieren</span>}
        </button>
        {presentMenu && (
          <button type="button" className="ws-btn ws-primary ws-btn-narrow" onClick={open('present')} aria-label="Weitere Präsentationsoptionen" aria-haspopup="menu" title="Weitere Optionen">
            <Icon name="chevron" />
          </button>
        )}
      </div>
      {onClose && (
        <button type="button" className="ws-btn has-text ws-done" onClick={onClose} aria-label="Fertig, Fenster schließen" title="Fertig (Esc)">
          <span>Fertig</span>
        </button>
      )}
      {menu?.kind === 'zoom' && (
        <Popover anchor={menu.el} onClose={close} role="menu" align="end" label="Zoom">
          <div className="b-pop-list">
            {CANVAS_ZOOM_STEPS.map((s) => (
              <button key={s} type="button" className={`b-pop-item${Math.abs(z - s) < 0.01 ? ' is-active' : ''}`} onClick={() => { zoom.set(s); close(); }}>
                {s === 1 ? 'Einpassen (100 %)' : `${s * 100} %`}
              </button>
            ))}
          </div>
        </Popover>
      )}
      {menu?.kind === 'present' && (
        <Popover anchor={menu.el} onClose={close} align="end" role="menu" label="Präsentieren">
          <div className="b-pop-list">
            <button type="button" className="b-pop-item" onClick={() => { close(); onPresent('start'); }}>
              <Icon name="play" className="b-pop-icon" /> Ab Anfang
            </button>
            <button type="button" className="b-pop-item" onClick={() => { close(); onPresent('current'); }}>
              <Icon name="play" className="b-pop-icon" /> Ab dieser Folie
            </button>
            <button type="button" className="b-pop-item" onClick={() => { close(); onPresent('current', true); }}>
              <Icon name="laptop" className="b-pop-icon" /> Mit Referentenansicht
            </button>
          </div>
        </Popover>
      )}
    </>
  );
}
