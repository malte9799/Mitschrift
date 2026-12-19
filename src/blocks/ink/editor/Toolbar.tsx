/** Werkzeugleiste der Handschrift: Seite, Werkzeuge, schnelle Farben und Breiten, Rückgängig. Alles Weitere steht in den Informationen. */
import { useState, useSyncExternalStore } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { HistoryButtons, WindowTools } from '@/blocks/workspace/bar';
import { Icon } from '@/ui/Icon';
import type { CanvasHistory } from '@/blocks/workspace/history';
import type { CanvasZoom } from '@/app/docZoom';
import { HIGHLIGHTER_COLORS, HIGHLIGHTER_WIDTHS, PEN_COLORS, PEN_WIDTHS, TOOL_LABELS, type InkPage, type PageTemplate } from '../model';
import { InkIcon } from './InkIcons';
import { clipboard } from './lasso';
import { ColorWidth, TemplateGrid, ToolOptions } from './ToolOptions';
import { drawIdOf, type ToolId, type ToolPrefs } from './toolState';

interface Props {
  page: InkPage;
  prefs: ToolPrefs;
  update: (p: Partial<ToolPrefs> | ((p: ToolPrefs) => Partial<ToolPrefs>)) => void;
  editable: boolean;
  mobile: boolean;
  history: CanvasHistory;
  fingerDraws: boolean;
  setFingerDraws: (v: boolean) => void;
  /** Neue Seite nach der aktuellen, optional mit anderer Vorlage. */
  addPage: (template?: PageTemplate) => void;
  pasteHere: () => void;
  /** Wird aufgerufen, wenn auf der Seite gezeichnet wird: schließt offene Menüs. */
  closeMenuRef: { current: (() => void) | null };
  /** Nur Vollfenster aus einer Textnotiz: Titel, Zoom, Informationen, „Fertig“. */
  window?: { title: string; zoom: CanvasZoom; inspectorOpen: boolean; toggleInspector?: () => void; onPresent: () => void; onClose?: () => void };
}

/** Hat das Gerät einen Touchscreen? Nur dann ist der Finger-Schalter in der Leiste nützlich. */
const hasTouch = typeof window !== 'undefined' && !!window.matchMedia?.('(any-pointer: coarse)').matches;

/** Werkzeuge mit weiteren Optionen: ein zweiter Klick auf das aktive Werkzeug öffnet sie. */
const WITH_OPTIONS: ToolId[] = ['pen', 'highlighter', 'shape', 'eraser'];

export function Toolbar(p: Props) {
  const { prefs, update, editable, mobile } = p;
  const [menu, setMenu] = useState<{ kind: 'tool' | 'color' | 'template'; el: HTMLElement } | null>(null);
  const close = () => setMenu(null);
  p.closeMenuRef.current = close;
  const clip = useSyncExternalStore(clipboard.subscribe, () => clipboard.get().length);
  const drawId = drawIdOf(prefs.tool);
  const hi = prefs.tool === 'highlighter';
  const colors = hi ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const widths = hi ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS;

  /** Punkt in der Größe der Breite; Textmarker sind viel breiter, daher eigener Maßstab. */
  const dot = (w: number) => {
    const d = Math.min(18, hi ? 4 + w * 0.5 : 3 + w * 1.4);
    return { width: d, height: d };
  };

  const tool = (id: ToolId, label: string, icon: React.ReactNode, key: string) => {
    const on = prefs.tool === id;
    const more = WITH_OPTIONS.includes(id);
    return (
      <button
        type="button"
        className={`ws-btn ik-tool${on ? ' is-active' : ''}`}
        aria-pressed={on}
        aria-label={label}
        title={`${label} (${key})${on && more ? ' – noch einmal klicken für Optionen' : ''}`}
        aria-haspopup={on && more ? 'dialog' : undefined}
        onClick={(e) => {
          const el = e.currentTarget;
          if (on && more) return setMenu(menu?.kind === 'tool' ? null : { kind: 'tool', el });
          update({ tool: id });
          close();
        }}
      >
        {icon}
      </button>
    );
  };

  return (
    <div className={`ws-toolbar${p.window ? '' : ' is-embedded'}`} role="toolbar" aria-label="Handschrift-Werkzeuge">
      {p.window && !mobile && <strong className="ws-tb-title">{p.window.title}</strong>}
      {editable && (
        <div className="ws-tb-tools">
          <div className="ws-tb-group ik-new">
            <button type="button" className="ws-btn has-text" onClick={() => p.addPage()} aria-label="Neue Seite" title="Neue Seite nach dieser">
              <Icon name="plus" />
              {!mobile && <span>Seite</span>}
            </button>
            <button type="button" className="ws-btn ws-btn-narrow" onClick={(e) => setMenu(menu?.kind === 'template' ? null : { kind: 'template', el: e.currentTarget })} aria-label="Vorlage der neuen Seite wählen" aria-haspopup="dialog" title="Vorlage wählen">
              <Icon name="chevron" />
            </button>
          </div>
          <span className="ws-tb-sep ik-new" />
          <div className="ws-tb-group" role="group" aria-label="Werkzeug">
            {tool('pen', TOOL_LABELS[prefs.penType], <InkIcon name="pen" />, 'P')}
            {tool('highlighter', 'Textmarker', <Icon name="marker" />, 'H')}
            {tool('eraser', 'Radierer', <InkIcon name="eraser" />, 'E')}
            {tool('lasso', 'Lasso', <InkIcon name="lasso" />, 'L')}
            {tool('shape', 'Form zeichnen', <Icon name="shapeRect" />, 'S')}
            {tool('laser', 'Laserpointer', <Icon name="laser" />, 'O')}
          </div>
          <span className="ws-tb-sep" />
          <HistoryButtons history={p.history} />
          {hasTouch && (
            <button type="button" className={`ws-btn ik-finger${p.fingerDraws ? ' is-active' : ''}`} aria-pressed={p.fingerDraws} aria-label="Mit Finger zeichnen" title="Mit Finger zeichnen. Sobald ein Stift erkannt wird, bleibt der Finger zum Blättern und Zoomen." onClick={() => p.setFingerDraws(!p.fingerDraws)}>
              <InkIcon name="finger" />
            </button>
          )}
          {/* Was vom Werkzeug abhängt, steht am Ende: So verschiebt sich beim Wechseln nichts. */}
          {/* Passt nicht alles, weichen erst die Breiten, dann die Farben einem Knopf für beides (Stil: ink-editor.css). */}
          {drawId && (
            <>
              <span className="ws-tb-sep" />
              <div className="ws-tb-group ik-colors" role="group" aria-label="Farbe">
                {colors.map((c) => (
                  <button key={c} type="button" className={`ik-swatch${prefs.color[drawId].toLowerCase() === c ? ' is-active' : ''}`} style={{ background: c }} aria-label={`Farbe ${c}`} aria-pressed={prefs.color[drawId].toLowerCase() === c} onClick={() => update((s) => ({ color: { ...s.color, [drawId]: c } }))} />
                ))}
              </div>
              <div className="ws-tb-group ik-widths" role="group" aria-label="Breite">
                {widths.map((w) => (
                  <button key={w} type="button" className={`ws-btn ik-width${prefs.width[drawId] === w ? ' is-active' : ''}`} aria-label={`Breite ${w}`} aria-pressed={prefs.width[drawId] === w} title={`${String(w).replace('.', ',')} pt`} onClick={() => update((s) => ({ width: { ...s.width, [drawId]: w } }))}>
                    <span style={dot(w)} />
                  </button>
                ))}
              </div>
              <button type="button" className="ws-btn ik-current" aria-label="Farbe und Breite" aria-haspopup="dialog" title="Farbe und Breite" onClick={(e) => setMenu(menu?.kind === 'color' ? null : { kind: 'color', el: e.currentTarget })}>
                <span className="ik-current-color" style={{ background: prefs.color[drawId] }} />
                <span className="ik-current-width">
                  <span style={dot(prefs.width[drawId])} />
                </span>
              </button>
            </>
          )}
          {prefs.tool === 'lasso' && clip > 0 && (
            <button type="button" className="ws-btn has-text" onClick={p.pasteHere} title="Kopierte Striche auf dieser Seite einfügen">
              Einfügen
            </button>
          )}
        </div>
      )}
      {p.window && <WindowTools {...p.window} mobile={mobile} presentMenu={false} />}

      {menu?.kind === 'tool' && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop" label="Werkzeug-Optionen">
          <ToolOptions prefs={prefs} update={update} fingerDraws={p.fingerDraws} setFingerDraws={p.setFingerDraws} />
        </Popover>
      )}
      {menu?.kind === 'color' && drawId && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop" label="Farbe und Breite">
          <div className="ws-tab">
            <ColorWidth prefs={prefs} update={update} sample />
          </div>
        </Popover>
      )}
      {menu?.kind === 'template' && (
        <Popover anchor={menu.el} onClose={close} className="ik-tplpop" label="Vorlage der neuen Seite">
          <TemplateGrid page={p.page} onPick={(t) => { close(); p.addPage(t); }} />
        </Popover>
      )}
    </div>
  );
}

