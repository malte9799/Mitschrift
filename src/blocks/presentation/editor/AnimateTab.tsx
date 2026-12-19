/** Inspektor „Animieren“: Aufbau des Elements und Folienübergang. */
import { BUILD_EFFECTS, DEFAULT_MORPH, SHAPES, TRANSITIONS, richText, type Build, type BuildEffect, type BuildTrigger, type Direction, type MorphOptions, type SlideElement, type TransitionType } from '../model';
import { updateSlide } from '../ops';
import { updateAllSlides } from './deckOps';
import { IconBtn, NumField, Row, Section, Seg, Select, Slider, usePE } from './ui';

const DIRS = [
  { id: 'left' as Direction, icon: 'arrowLeft' as const, title: 'Nach links' },
  { id: 'right' as Direction, icon: 'arrowRight' as const, title: 'Nach rechts' },
  { id: 'up' as Direction, icon: 'arrowUp' as const, title: 'Nach oben' },
  { id: 'down' as Direction, icon: 'arrowDown' as const, title: 'Nach unten' },
];
const TRIGGERS: { id: BuildTrigger; label: string }[] = [
  { id: 'click', label: 'Beim Klick' },
  { id: 'with', label: 'Mit vorherigem' },
  { id: 'after', label: 'Nach vorherigem' },
];

export function elLabel(el: SlideElement): string {
  if (el.type === 'text') return richText(el.doc).trim().slice(0, 28) || 'Textfeld';
  if (el.type === 'shape') return richText(el.doc).trim().slice(0, 28) || SHAPES.find((s) => s.id === el.shape)?.label || 'Form';
  return el.alt || 'Bild';
}

export function AnimateTab() {
  const pe = usePE();
  const { selected, slide, editable, index } = pe;
  const single = selected.length === 1 ? selected[0] : null;
  const build = single?.build;
  const setBuild = (p: Partial<Build>) => single && pe.patch([single.id], (e) => ({ build: { ...(e.build as Build), ...p } }) as Partial<SlideElement>);
  const t = slide.data.transition;
  const meta = TRANSITIONS.find((x) => x.id === t.type);
  const morph: MorphOptions = { ...DEFAULT_MORPH, ...t.morph };
  const setMorph = (m: Partial<MorphOptions>) => pe.updateSlide((d) => ({ ...d, transition: { ...d.transition, morph: { ...DEFAULT_MORPH, ...d.transition.morph, ...m } } }));
  const builds = slide.data.elements.filter((e) => e.build).sort((a, b) => a.build!.order - b.build!.order);

  const chooseEffect = (id: BuildEffect | 'none') => {
    if (!single) return;
    if (id === 'none') return pe.patch([single.id], () => ({ build: undefined }));
    const eff = BUILD_EFFECTS.find((b) => b.id === id)!;
    const order = Math.max(0, ...builds.map((b) => b.build!.order)) + 1;
    pe.patch([single.id], (e) => ({ build: { trigger: 'click', duration: 500, delay: 0, order, ...(e.build ?? {}), effect: id, direction: eff.directional ? (e.build?.direction ?? 'left') : undefined } as Build }));
  };

  const swap = (i: number, j: number) => {
    const a = builds[i];
    const b = builds[j];
    if (!a || !b) return;
    updateSlide(pe.ref, index, (d) => ({ ...d, elements: d.elements.map((e) => (e.id === a.id ? { ...e, build: { ...e.build!, order: b.build!.order } } : e.id === b.id ? { ...e, build: { ...e.build!, order: a.build!.order } } : e)) }));
  };

  return (
    <div className="ws-tab" aria-disabled={!editable}>
      <Section title="Aufbau des Elements">
        {!single ? (
          <p className="ws-hint-s">Wähle ein einzelnes Element, um einen Aufbau festzulegen.</p>
        ) : (
          <>
            <Row label="Effekt">
              <Select label="Aufbau-Effekt" value={build?.effect ?? 'none'} disabled={!editable} options={[{ id: 'none', label: 'Kein' }, ...BUILD_EFFECTS.map((b) => ({ id: b.id as string, label: b.label }))]} onChange={(v) => chooseEffect(v as BuildEffect | 'none')} />
            </Row>
            {build && (
              <>
                <Row label="Start">
                  <Select label="Auslöser" value={build.trigger} disabled={!editable} options={TRIGGERS} onChange={(v) => setBuild({ trigger: v })} />
                </Row>
                {BUILD_EFFECTS.find((b) => b.id === build.effect)?.directional && (
                  <Row label="Richtung">
                    <Seg label="Richtung des Aufbaus" value={build.direction} options={DIRS} onChange={(v) => setBuild({ direction: v })} />
                  </Row>
                )}
                {build.effect !== 'appear' && (
                  <Row label="Dauer" wide>
                    <Slider label="Dauer des Aufbaus" min={100} max={3000} step={50} value={build.duration} format={(v) => `${(v / 1000).toFixed(2).replace('.', ',')} s`} onChange={(v) => setBuild({ duration: v })} />
                  </Row>
                )}
                <NumField label="Verzögerung (ms)" value={build.delay} min={0} max={10000} step={100} onChange={(v) => setBuild({ delay: v })} />
              </>
            )}
          </>
        )}
        {builds.length > 0 && (
          <>
            <h4 className="ws-sub">Reihenfolge</h4>
            <ol className="pe-buildlist">
              {builds.map((el, i) => (
                <li key={el.id} className={selected.some((s) => s.id === el.id) ? 'is-sel' : ''}>
                  <button type="button" className="pe-build-pick" onClick={() => pe.setSelection([el.id])}>
                    <span className="pe-build-n">{i + 1}</span>
                    <span className="pe-build-l">{elLabel(el)}</span>
                    <span className="pe-build-t">{BUILD_EFFECTS.find((b) => b.id === el.build!.effect)?.label}</span>
                  </button>
                  {editable && (
                    <>
                      <IconBtn icon="arrowUp" label="Früher" disabled={i === 0} onClick={() => swap(i, i - 1)} keep={false} />
                      <IconBtn icon="arrowDown" label="Später" disabled={i === builds.length - 1} onClick={() => swap(i, i + 1)} keep={false} />
                    </>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
      </Section>
      <Section title="Folienübergang">
        <p className="ws-hint-s">Gilt beim Wechsel zu dieser Folie.</p>
        <Row label="Art">
          <Select label="Übergang" value={t.type} disabled={!editable} options={TRANSITIONS.map((x) => ({ id: x.id as string, label: x.label }))} onChange={(v) => pe.updateSlide((d) => ({ ...d, transition: { ...d.transition, type: v as TransitionType } }))} />
        </Row>
        {meta?.directional && (
          <Row label="Richtung">
            <Seg label="Richtung des Übergangs" value={t.direction} options={DIRS} onChange={(v) => pe.updateSlide((d) => ({ ...d, transition: { ...d.transition, direction: v } }))} />
          </Row>
        )}
        {t.type !== 'none' && (
          <Row label="Dauer" wide>
            <Slider label="Dauer des Übergangs" min={100} max={3000} step={50} value={t.duration} format={(v) => `${(v / 1000).toFixed(2).replace('.', ',')} s`} onChange={(v) => pe.updateSlide((d) => ({ ...d, transition: { ...d.transition, duration: v } }))} />
          </Row>
        )}
        {t.type === 'magic' && (
          <>
            <Row label="Abgleich">
              <Select label="Abgleich der Objekte" value={morph.match} disabled={!editable} options={[{ id: 'auto', label: 'Automatisch' }, { id: 'id', label: 'Nur gleiche Objekte' }]} onChange={(v) => setMorph({ match: v as MorphOptions['match'] })} />
            </Row>
            <Row label="Text">
              <Select label="Text beim Morphen" value={morph.text} disabled={!editable} options={[{ id: 'object', label: 'Ganze Objekte' }, { id: 'word', label: 'Wörter' }, { id: 'char', label: 'Zeichen' }]} onChange={(v) => setMorph({ text: v as MorphOptions['text'] })} />
            </Row>
            <p className="ws-hint-s">Ähnliche Objekte der beiden Folien (Formen, Bilder, Texte) werden einander zugeordnet und gehen weich ineinander über. „Nur gleiche Objekte“ verbindet nur Kopien desselben Objekts (z. B. nach „Duplizieren“).</p>
          </>
        )}
        {editable && (
          <button type="button" className="ws-linkbtn" onClick={() => updateAllSlides(pe.ref, (d) => ({ ...d, transition: { ...t } }))}>
            Auf alle Folien anwenden
          </button>
        )}
      </Section>
    </div>
  );
}
