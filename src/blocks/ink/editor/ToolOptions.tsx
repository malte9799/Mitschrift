/** Optionen des Werkzeugs und Seiten-Vorlagen – in den Informationen und in den Menüs der Leiste. */
import { useMemo } from 'react';
import { Row, Section, Seg, Slider } from '@/blocks/workspace/ui';
import { pageDims, HIGHLIGHTER_COLORS, PAGE_TEMPLATES, PEN_COLORS, TEMPLATE_LABELS, TOOL_LABELS, type InkPage, type InkPageAttrs, type PageTemplate } from '../model';
import { pageToSvg, strokePath, svgDataUri } from '../render';
import { drawIdOf, ERASER_MODES, ERASER_SIZES, PEN_TYPES, strokeToolOf, type ToolPrefs } from './toolState';

type Update = (p: Partial<ToolPrefs> | ((p: ToolPrefs) => Partial<ToolPrefs>)) => void;

/** Geschwungener Probestrich mit an- und abschwellendem Druck. */
const SAMPLE = Array.from({ length: 41 }, (_, i) => [10 + i * 5.5, 22 + Math.sin(i / 5) * 9, 0.25 + 0.6 * Math.sin((i / 40) * Math.PI)]).flat();

function StrokeSample({ prefs }: { prefs: ToolPrefs }) {
  const id = drawIdOf(prefs.tool)!;
  const p = useMemo(() => strokePath({ id: 'probe', tool: strokeToolOf(prefs), color: prefs.color[id], width: prefs.width[id], pts: SAMPLE }), [prefs, id]);
  const color = prefs.color[id];
  return (
    <svg className="ik-sample" viewBox="0 0 240 44" aria-hidden="true">
      {p.mode === 'stroke' ? <path d={p.d} fill="none" stroke={color} strokeWidth={prefs.width[id]} strokeLinecap="round" strokeLinejoin="round" /> : <path d={p.d} fill={color} opacity={prefs.tool === 'highlighter' ? 0.5 : 1} />}
    </svg>
  );
}

const HINTS = {
  lasso: 'Striche umfahren, um sie auszuwählen. Danach verschieben, an den Ecken skalieren, umfärben, duplizieren oder löschen.',
  laser: 'Zeigt einen roten Punkt mit Schweif, der nach einer Sekunde verblasst. Nichts davon wird gespeichert.',
};

/** Farbe und Breite des aktiven Stifts; `sample` zeigt dazu einen Probestrich (Menü der Leiste). */
export function ColorWidth({ prefs, update, sample }: { prefs: ToolPrefs; update: Update; sample?: boolean }) {
  const drawId = drawIdOf(prefs.tool);
  if (!drawId) return null;
  const hi = prefs.tool === 'highlighter';
  const colors = hi ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const color = prefs.color[drawId].toLowerCase();
  return (
    <Section title="Farbe und Breite">
      {sample && <StrokeSample prefs={prefs} />}
      <div className="ik-palette" role="group" aria-label="Farbe">
        {colors.map((c) => (
          <button key={c} type="button" className={`ik-swatch${color === c ? ' is-active' : ''}`} style={{ background: c }} aria-label={`Farbe ${c}`} aria-pressed={color === c} onClick={() => update((s) => ({ color: { ...s.color, [drawId]: c } }))} />
        ))}
        <label className={`ik-swatch ik-swatch-custom${colors.every((c) => c !== color) ? ' is-active' : ''}`} title="Eigene Farbe">
          <input type="color" value={prefs.color[drawId]} aria-label="Eigene Farbe" onChange={(e) => update((s) => ({ color: { ...s.color, [drawId]: e.target.value } }))} />
        </label>
      </div>
      <Slider label="Breite" min={hi ? 4 : 0.5} max={hi ? 40 : 12} step={hi ? 1 : 0.1} value={prefs.width[drawId]} format={(v) => `${v.toFixed(hi ? 0 : 1).replace('.', ',')} pt`} onChange={(v) => update((s) => ({ width: { ...s.width, [drawId]: v } }))} />
    </Section>
  );
}

export function ToolOptions({ prefs, update, fingerDraws, setFingerDraws }: { prefs: ToolPrefs; update: Update; fingerDraws: boolean; setFingerDraws: (v: boolean) => void }) {
  const drawId = drawIdOf(prefs.tool);
  const hi = prefs.tool === 'highlighter';
  const title = prefs.tool === 'eraser' ? 'Radierer' : prefs.tool === 'lasso' ? 'Lasso' : prefs.tool === 'laser' ? 'Laserpointer' : hi ? 'Textmarker' : prefs.tool === 'shape' ? 'Form' : 'Stift';
  return (
    <div className="ws-tab">
      <Section title={title}>
        {drawId && <StrokeSample prefs={prefs} />}
        {drawId && !hi && (
          <div className="ik-pens" role="group" aria-label="Stiftart">
            {PEN_TYPES.map((t) => (
              <button key={t} type="button" className={`ik-chip${prefs.penType === t ? ' is-active' : ''}`} aria-pressed={prefs.penType === t} onClick={() => update({ penType: t })}>
                {TOOL_LABELS[t]}
              </button>
            ))}
          </div>
        )}
        {prefs.tool === 'shape' && <p className="ws-hint-s">Linie, Rechteck, Ellipse oder Dreieck freihand zeichnen – beim Loslassen wird die Form sauber. Mit dem Stift genügt es, am Ende kurz stillzuhalten.</p>}
        {prefs.tool === 'lasso' && <p className="ws-hint-s">{HINTS.lasso}</p>}
        {prefs.tool === 'laser' && <p className="ws-hint-s">{HINTS.laser}</p>}
        {prefs.tool === 'eraser' && (
          <>
            <div className="ik-pens" role="group" aria-label="Radierer">
              {ERASER_MODES.map((m) => (
                <button key={m.id} type="button" className={`ik-chip${prefs.eraserMode === m.id ? ' is-active' : ''}`} aria-pressed={prefs.eraserMode === m.id} onClick={() => update({ eraserMode: m.id })}>
                  {m.label}
                </button>
              ))}
            </div>
            <p className="ws-hint-s">{ERASER_MODES.find((m) => m.id === prefs.eraserMode)!.hint}.</p>
            <Row label="Größe">
              <Seg label="Radiergröße" value={prefs.eraserSize} onChange={(v) => update({ eraserSize: v })} options={ERASER_SIZES.map((r, i) => ({ id: r, label: ['S', 'M', 'L', 'XL'][i] }))} />
            </Row>
          </>
        )}
      </Section>
      {drawId && <ColorWidth prefs={prefs} update={update} />}
      <Section title="Eingabe">
        <label className="ws-check">
          <input type="checkbox" checked={fingerDraws} onChange={(e) => setFingerDraws(e.target.checked)} />
          <span>Mit dem Finger zeichnen</span>
        </label>
        <p className="ws-hint-s">Sobald ein Stift erkannt wird, schiebt und zoomt der Finger nur noch.</p>
      </Section>
    </div>
  );
}

/** Seiten-Vorlagen mit Vorschau, wie die Layouts der Folien. */
export function TemplateGrid({ page, current, onPick }: { page: InkPage; current?: PageTemplate; onPick: (t: PageTemplate) => void }) {
  const { size, orientation, w, h, color } = page;
  const minis = useMemo(() => {
    // Ein kleiner Ausschnitt statt der verkleinerten Seite, sonst sind die Linien nicht zu erkennen.
    const d = pageDims({ size, orientation, w, h });
    const base: InkPageAttrs = { size: 'custom', orientation, w: 210, h: Math.round((210 * d.h) / d.w), color, bg: '', template: 'blank' };
    return PAGE_TEMPLATES.map((t) => svgDataUri(pageToSvg({ id: t, ...base, template: t, strokes: [] })));
  }, [size, orientation, w, h, color]);
  return (
    <div className="ik-templates" role="group" aria-label="Vorlagen">
      {PAGE_TEMPLATES.map((t, i) => (
        <button key={t} type="button" className={`ik-template${current === t ? ' is-active' : ''}`} aria-pressed={current === t} onClick={() => onPick(t)}>
          <img src={minis[i]} alt="" draggable={false} />
          <span>{TEMPLATE_LABELS[t]}</span>
        </button>
      ))}
    </div>
  );
}
