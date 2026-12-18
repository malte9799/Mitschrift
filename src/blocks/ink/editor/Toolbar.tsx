/** Werkzeugleiste: Werkzeuge, Farben, Breiten, Rückgängig, Finger-Schalter, Seite, Export, Seitenübersicht. */
import { useState, useSyncExternalStore } from 'react';
import { Popover } from '@/blocks/collection/Popover';
import { Icon } from '@/ui/Icon';
import { HIGHLIGHTER_COLORS, HIGHLIGHTER_WIDTHS, PEN_COLORS, PEN_WIDTHS, TOOL_LABELS } from '../model';
import { InkIcon } from './InkIcons';
import { ExportMenu, PageMenu } from './menus';
import { drawIdOf, ERASER_MODES, ERASER_SIZES, PEN_TYPES, type ToolId, type ToolPrefs } from './toolState';
import type { InkRef } from '../ops';
import type { InkDoc } from '../model';
import { clipboard } from './lasso';

interface Props {
  ink: InkRef;
  doc: InkDoc;
  prefs: ToolPrefs;
  update: (p: Partial<ToolPrefs> | ((p: ToolPrefs) => Partial<ToolPrefs>)) => void;
  editable: boolean;
  fingerDraws: boolean;
  setFingerDraws: (v: boolean) => void;
  railOpen: boolean;
  toggleRail: () => void;
  pageIndex: number;
  title: string;
  zoom: number;
  zoomTo: (z: number) => void;
  pasteHere: () => void;
  /** Wird vom Arbeitsbereich aufgerufen, wenn auf der Seite gezeichnet wird: schließt offene Menüs. */
  closeMenuRef: { current: (() => void) | null };
  /** Vollbild im Text: schließt das Fenster. */
  onClose?: () => void;
}

type MenuKind = 'pen' | 'eraser' | 'page' | 'export' | 'zoom';
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4];

export function Toolbar(p: Props) {
  const { prefs, update, editable, ink, doc } = p;
  const [menu, setMenu] = useState<{ kind: MenuKind; el: HTMLElement } | null>(null);
  const open = (kind: MenuKind) => (e: React.MouseEvent<HTMLElement>) => setMenu(menu?.kind === kind ? null : { kind, el: e.currentTarget });
  const close = () => setMenu(null);
  p.closeMenuRef.current = () => setMenu(null);
  const clip = useSyncExternalStore(clipboard.subscribe, () => clipboard.get().length);
  const editor = ink.editor;
  const drawId = drawIdOf(prefs.tool);
  const hi = prefs.tool === 'highlighter';
  const colors = hi ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const widths = hi ? HIGHLIGHTER_WIDTHS : PEN_WIDTHS;

  const pick = (tool: ToolId) => (e: React.MouseEvent<HTMLElement>) => {
    if (prefs.tool === tool && (tool === 'pen' || tool === 'eraser')) setMenu(menu?.kind === tool ? null : { kind: tool, el: e.currentTarget });
    else {
      update({ tool });
      close();
    }
  };
  const tbtn = (tool: ToolId, label: string, icon: React.ReactNode, key: string) => (
    <button type="button" className={`ik-btn ik-tool${prefs.tool === tool ? ' is-active' : ''}`} aria-pressed={prefs.tool === tool} aria-label={label} title={`${label} (${key})`} onClick={pick(tool)} aria-haspopup={tool === 'pen' || tool === 'eraser' ? 'dialog' : undefined}>
      {icon}
    </button>
  );

  return (
    <div className="ik-toolbar" role="toolbar" aria-label="Handschrift-Werkzeuge">
      {editable && (
        <>
          <div className="ik-group">
            {tbtn('pen', TOOL_LABELS[prefs.penType], <InkIcon name="pen" />, 'P')}
            {tbtn('highlighter', 'Textmarker', <Icon name="marker" />, 'H')}
            {tbtn('eraser', 'Radierer', <InkIcon name="eraser" />, 'E')}
            {tbtn('lasso', 'Lasso', <InkIcon name="lasso" />, 'L')}
            {tbtn('shape', 'Form zeichnen', <Icon name="shapeRect" />, 'S')}
            {tbtn('laser', 'Laserpointer', <Icon name="laser" />, 'O')}
          </div>
          <span className="ik-sep" />
          {drawId && (
            <div className="ik-group ik-colors" role="group" aria-label="Farbe">
              {colors.map((c) => (
                <button key={c} type="button" className={`ik-swatch${prefs.color[drawId].toLowerCase() === c ? ' is-active' : ''}`} style={{ background: c }} aria-label={`Farbe ${c}`} aria-pressed={prefs.color[drawId].toLowerCase() === c} onClick={() => update((s) => ({ color: { ...s.color, [drawId]: c } }))} />
              ))}
              <label className={`ik-swatch ik-swatch-custom${colors.every((c) => c !== prefs.color[drawId].toLowerCase()) ? ' is-active' : ''}`} title="Eigene Farbe">
                <input type="color" value={prefs.color[drawId]} aria-label="Eigene Farbe" onChange={(e) => update((s) => ({ color: { ...s.color, [drawId]: e.target.value } }))} />
              </label>
            </div>
          )}
          {drawId && (
            <div className="ik-group" role="group" aria-label="Breite">
              {widths.map((w) => (
                <button key={w} type="button" className={`ik-btn ik-width${prefs.width[drawId] === w ? ' is-active' : ''}`} aria-label={`Breite ${w}`} aria-pressed={prefs.width[drawId] === w} title={`${w} pt`} onClick={() => update((s) => ({ width: { ...s.width, [drawId]: w } }))}>
                  <span style={{ width: Math.min(18, 3 + w * 1.4), height: Math.min(18, 3 + w * 1.4) }} />
                </button>
              ))}
            </div>
          )}
          {prefs.tool === 'eraser' && (
            <div className="ik-group" role="group" aria-label="Radiergröße">
              {ERASER_SIZES.map((r) => (
                <button key={r} type="button" className={`ik-btn ik-width${prefs.eraserSize === r ? ' is-active' : ''}`} aria-label={`Radiergröße ${r}`} aria-pressed={prefs.eraserSize === r} onClick={() => update({ eraserSize: r })}>
                  <span className="is-ring" style={{ width: 4 + r, height: 4 + r }} />
                </button>
              ))}
              <button type="button" className="ik-btn ik-btn-text" onClick={open('eraser')} aria-haspopup="dialog">
                {ERASER_MODES.find((m) => m.id === prefs.eraserMode)!.label}
              </button>
            </div>
          )}
          {prefs.tool === 'pen' && (
            <button type="button" className="ik-btn ik-btn-text" onClick={open('pen')} aria-haspopup="dialog" title="Stiftart wählen">
              {TOOL_LABELS[prefs.penType]}
              <Icon name="chevron" />
            </button>
          )}
          {prefs.tool === 'lasso' && clip > 0 && (
            <button type="button" className="ik-btn ik-btn-text" onClick={p.pasteHere} title="Kopierte Striche auf dieser Seite einfügen">
              Einfügen
            </button>
          )}
          <span className="ik-sep" />
          <div className="ik-group">
            <button type="button" className="ik-btn" aria-label="Rückgängig" title="Rückgängig (⌘Z)" onClick={() => editor.commands.undo()} disabled={!editor.can().undo()}>
              <Icon name="undo" />
            </button>
            <button type="button" className="ik-btn" aria-label="Wiederholen" title="Wiederholen (⇧⌘Z)" onClick={() => editor.commands.redo()} disabled={!editor.can().redo()}>
              <Icon name="redo" />
            </button>
            <button
              type="button"
              className={`ik-btn ik-btn-text${p.fingerDraws ? ' is-active' : ''}`}
              aria-pressed={p.fingerDraws}
              onClick={() => p.setFingerDraws(!p.fingerDraws)}
              title="Mit Finger zeichnen. Sobald ein Stift erkannt wird, bleibt der Finger zum Blättern und Zoomen."
            >
              <InkIcon name="finger" />
              <span className="ik-label">Finger</span>
            </button>
          </div>
        </>
      )}
      <span className="ik-spacer" />
      <div className="ik-group">
        <button type="button" className="ik-btn ik-btn-text" onClick={open('zoom')} aria-haspopup="dialog" aria-label="Zoom" title="Zoom">
          {Math.round(p.zoom * 100)} %
        </button>
        {editable && (
          <button type="button" className="ik-btn ik-btn-text" onClick={open('page')} aria-haspopup="dialog" title="Papier der Seite">
            <InkIcon name="page" />
            <span className="ik-label">Seite</span>
          </button>
        )}
        <button type="button" className="ik-btn ik-btn-text" onClick={open('export')} aria-haspopup="dialog" title="Exportieren">
          <Icon name="download" />
          <span className="ik-label">Export</span>
        </button>
        <button type="button" className={`ik-btn${p.railOpen ? ' is-active' : ''}`} aria-pressed={p.railOpen} aria-label="Seitenübersicht" title="Seitenübersicht" onClick={p.toggleRail}>
          <InkIcon name="pages" />
        </button>
        {p.onClose && (
          <button type="button" className="ik-btn ik-btn-text ik-close" onClick={p.onClose} title="Schließen (Esc)">
            <Icon name="x" />
            <span>Fertig</span>
          </button>
        )}
      </div>

      {menu?.kind === 'pen' && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop" label="Stiftart">
          {PEN_TYPES.map((t) => (
            <button key={t} type="button" className={`b-pop-item ik-pop-item${prefs.penType === t ? ' is-active' : ''}`} onClick={() => { update({ penType: t, tool: 'pen' }); close(); }}>
              <span>{TOOL_LABELS[t]}</span>
              {prefs.penType === t && <Icon name="check" />}
            </button>
          ))}
        </Popover>
      )}
      {menu?.kind === 'eraser' && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop" label="Radierer">
          {ERASER_MODES.map((m) => (
            <button key={m.id} type="button" className={`b-pop-item ik-pop-item${prefs.eraserMode === m.id ? ' is-active' : ''}`} title={m.hint} onClick={() => { update({ eraserMode: m.id, tool: 'eraser' }); close(); }}>
              <span>{m.label}</span>
              {prefs.eraserMode === m.id && <Icon name="check" />}
            </button>
          ))}
        </Popover>
      )}
      {menu?.kind === 'zoom' && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop" align="end" label="Zoom">
          {ZOOMS.map((z) => (
            <button key={z} type="button" className={`b-pop-item ik-pop-item${Math.abs(p.zoom - z) < 0.01 ? ' is-active' : ''}`} onClick={() => { p.zoomTo(z); close(); }}>
              <span>{Math.round(z * 100)} %</span>
            </button>
          ))}
        </Popover>
      )}
      {menu?.kind === 'page' && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop ik-pop-wide" align="end" label="Seite">
          <PageMenu ink={ink} doc={doc} pageIndex={p.pageIndex} onClose={close} />
        </Popover>
      )}
      {menu?.kind === 'export' && (
        <Popover anchor={menu.el} onClose={close} className="ik-pop" align="end" label="Exportieren">
          <ExportMenu doc={doc} pageIndex={p.pageIndex} title={p.title} onDone={close} />
        </Popover>
      )}
    </div>
  );
}
