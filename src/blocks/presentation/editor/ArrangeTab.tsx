/** Inspektor „Anordnen“: Position, Größe, Ausrichten, Ebenen, Sperren. */
import { useState } from 'react';
import { boundsOf, type SlideElement } from '../model';
import { isLine, scaleInto } from './geometry';
import { makeActions } from './actions';
import { IconBtn, NumField, Row, Section, Seg, usePE } from './ui';

export function ArrangeTab() {
  const pe = usePE();
  const { selected, editable } = pe;
  const [target, setTarget] = useState<'selection' | 'slide'>('selection');
  const act = makeActions(pe);
  if (!selected.length) return <p className="ws-hint">Wähle ein oder mehrere Elemente aus, um sie anzuordnen.</p>;
  const single = selected.length === 1 ? selected[0] : null;
  const b = single ?? boundsOf(selected)!;
  const ids = selected.map((e) => e.id);
  const line = !!single && isLine(single);
  const locked = selected.every((e) => e.locked);
  const dis = !editable;

  const set = (k: 'x' | 'y' | 'w' | 'h' | 'rotation', v: number) => {
    if (single) {
      pe.patch(ids, () => ({ [k]: k === 'rotation' ? ((v % 360) + 360) % 360 : v }) as Partial<SlideElement>);
      return;
    }
    const box = { x: b.x, y: b.y, w: b.w, h: b.h };
    const to = { ...box, [k]: k === 'w' || k === 'h' ? Math.max(24, v) : v };
    const scaled = scaleInto(selected.map((e) => ({ x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation })), box, to);
    pe.patch(ids, (e) => {
      const g = scaled[selected.findIndex((s) => s.id === e.id)];
      return { x: Math.round(g.x), y: Math.round(g.y), w: Math.round(g.w), h: Math.round(g.h) };
    });
  };
  const toSlide = selected.length === 1 || target === 'slide';

  return (
    <div className="ws-tab">
      <Section title="Position und Größe">
        <div className="ws-grid2">
          <NumField label="X" value={b.x} disabled={dis || locked} onChange={(v) => set('x', v)} />
          <NumField label="Y" value={b.y} disabled={dis || locked} onChange={(v) => set('y', v)} />
          <NumField label="Breite" value={b.w} min={1} disabled={dis || locked} onChange={(v) => set('w', v)} />
          <NumField label="Höhe" value={b.h} min={1} disabled={dis || locked || line} onChange={(v) => set('h', v)} />
          {single && <NumField label="Drehung" value={single.rotation} unit="°" disabled={dis || locked} onChange={(v) => set('rotation', v)} />}
        </div>
        <button type="button" className={`ws-linkbtn${locked ? ' is-on' : ''}`} disabled={dis} onClick={act.toggleLock} aria-pressed={locked}>
          {locked ? 'Entsperren' : 'Sperren'}
        </button>
      </Section>
      <Section title="Ausrichten">
        {selected.length > 1 && <Seg label="Ausrichten an" value={target} onChange={setTarget} options={[{ id: 'selection', label: 'Auswahl' }, { id: 'slide', label: 'Folie' }]} />}
        <div className="ws-btnrow">
          <IconBtn icon="alignLeft" label="Links ausrichten" disabled={dis} onClick={() => act.align('left', toSlide)} />
          <IconBtn icon="alignCenter" label="Waagrecht zentrieren" disabled={dis} onClick={() => act.align('centerH', toSlide)} />
          <IconBtn icon="alignRight" label="Rechts ausrichten" disabled={dis} onClick={() => act.align('right', toSlide)} />
          <IconBtn icon="alignTop" label="Oben ausrichten" disabled={dis} onClick={() => act.align('top', toSlide)} />
          <IconBtn icon="alignMiddleV" label="Senkrecht zentrieren" disabled={dis} onClick={() => act.align('centerV', toSlide)} />
          <IconBtn icon="alignBottom" label="Unten ausrichten" disabled={dis} onClick={() => act.align('bottom', toSlide)} />
        </div>
        <div className="ws-btnrow">
          <IconBtn icon="distH" label="Waagrecht verteilen" disabled={dis || selected.length < 3} onClick={() => act.distribute('h')} />
          <IconBtn icon="distV" label="Senkrecht verteilen" disabled={dis || selected.length < 3} onClick={() => act.distribute('v')} />
        </div>
      </Section>
      <Section title="Ebene">
        <div className="ws-btnrow">
          <IconBtn icon="layerFront" label="Ganz nach vorne" disabled={dis} onClick={() => act.order('front')} />
          <IconBtn icon="layerUp" label="Nach vorne" disabled={dis} onClick={() => act.order('forward')} />
          <IconBtn icon="layerDown" label="Nach hinten" disabled={dis} onClick={() => act.order('backward')} />
          <IconBtn icon="layerBack" label="Ganz nach hinten" disabled={dis} onClick={() => act.order('back')} />
        </div>
      </Section>
      <Row>
        <span className="ws-hint-s">Tipp: Pfeiltasten verschieben um 1, mit ⇧ um 10.</span>
      </Row>
    </div>
  );
}
