/** Inspektor „Folie“ (Layout, Hintergrund) und „Thema“ (Design, Seitenverhältnis). */
import { useMemo } from 'react';
import { pickImage } from '@/editor/image/files';
import { THEMES, createSlide, type Aspect, type Background, type ThemeId } from '../model';
import { moveSlides, setDeckAttrs } from '../ops';
import { SlideView } from '../render/SlideView';
import { ColorButton } from './ColorPicker';
import { changeAspect } from './deckOps';
import { LayoutGrid } from './LayoutGrid';
import { applyLayout } from './layoutApply';
import { IconBtn, NumField, Row, Section, Seg, Slider, usePE } from './ui';

export function SlideTab() {
  const pe = usePE();
  const { slide, theme, deck, editable, index } = pe;
  const bg = slide.data.background;
  const setBg = (b: Background) => pe.updateSlide((d) => ({ ...d, background: b }));
  const kind = (k: Background['kind']) => {
    if (k === bg.kind) return;
    if (k === 'theme') setBg({ kind: 'theme' });
    else if (k === 'color') setBg({ kind: 'color', color: 'theme:bg' });
    else if (k === 'gradient') setBg({ kind: 'gradient', from: 'theme:c1', to: 'theme:c2', angle: 135 });
    else pickImage((src) => setBg({ kind: 'image', src, dim: 0.3 }));
  };
  return (
    <div className="pe-tab" aria-disabled={!editable}>
      <Section title="Layout">
        <LayoutGrid theme={theme} aspect={deck.aspect} current={slide.data.layout} width={104} onPick={(l) => editable && pe.updateSlide((d) => applyLayout(d, l, deck.aspect))} />
      </Section>
      <Section title="Hintergrund">
        <Seg label="Hintergrundart" value={bg.kind} onChange={kind} disabled={!editable} options={[{ id: 'theme', label: 'Thema' }, { id: 'color', label: 'Farbe' }, { id: 'gradient', label: 'Verlauf' }, { id: 'image', label: 'Bild' }]} />
        {bg.kind === 'color' && (
          <Row label="Farbe">
            <ColorButton theme={theme} label="Hintergrundfarbe" value={bg.color} onChange={(c) => setBg({ kind: 'color', color: c })} />
          </Row>
        )}
        {bg.kind === 'gradient' && (
          <>
            <Row label="Von – bis">
              <ColorButton theme={theme} label="Verlauf Anfangsfarbe" value={bg.from} onChange={(c) => setBg({ ...bg, from: c })} />
              <ColorButton theme={theme} label="Verlauf Endfarbe" value={bg.to} onChange={(c) => setBg({ ...bg, to: c })} />
            </Row>
            <NumField label="Winkel" unit="°" value={bg.angle} min={0} max={360} onChange={(v) => setBg({ ...bg, angle: v })} />
          </>
        )}
        {bg.kind === 'image' && (
          <>
            <button type="button" className="pe-linkbtn" onClick={() => pickImage((src) => setBg({ ...bg, src }))}>
              Bild ersetzen …
            </button>
            <Row label="Abdunkeln" wide>
              <Slider label="Bild abdunkeln" min={0} max={90} value={Math.round(bg.dim * 100)} format={(v) => `${v} %`} onChange={(v) => setBg({ ...bg, dim: v / 100 })} />
            </Row>
          </>
        )}
      </Section>
      <Section title="Folie">
        <label className="pe-check">
          <input type="checkbox" checked={slide.data.skip} disabled={!editable} onChange={(e) => pe.updateSlide((d) => ({ ...d, skip: e.target.checked }))} />
          <span>Beim Präsentieren überspringen</span>
        </label>
        {editable && (
          <div className="pe-btnrow">
            <IconBtn icon="arrowLeft" label="Folie nach vorn schieben" disabled={index === 0} onClick={() => { moveSlides(pe.ref, [index], index - 1); pe.setActive(slide.id); }} keep={false} />
            <IconBtn icon="arrowRight" label="Folie nach hinten schieben" disabled={index >= deck.slides.length - 1} onClick={() => { moveSlides(pe.ref, [index], index + 2); pe.setActive(slide.id); }} keep={false} />
          </div>
        )}
      </Section>
    </div>
  );
}

function ThemeCard({ id, active, aspect, onPick, disabled }: { id: ThemeId; active: boolean; aspect: Aspect; onPick: () => void; disabled?: boolean }) {
  const theme = THEMES.find((t) => t.id === id)!;
  const data = useMemo(() => createSlide('titleContent', aspect, { 0: 'Titel', 1: 'Text' }).data, [aspect]);
  return (
    <button type="button" disabled={disabled} className={`pe-theme${active ? ' is-active' : ''}`} onClick={onPick} aria-pressed={active} aria-label={`Thema ${theme.name}`}>
      <SlideView data={data} theme={theme} aspect={aspect} width={112} mode="thumb" />
      <span>{theme.name}</span>
    </button>
  );
}

export function ThemeTab() {
  const pe = usePE();
  const { deck, editable } = pe;
  return (
    <div className="pe-tab" aria-disabled={!editable}>
      <Section title="Thema">
        <div className="pe-themes">
          {THEMES.map((t) => (
            <ThemeCard key={t.id} id={t.id} active={deck.theme === t.id} aspect={deck.aspect} disabled={!editable} onPick={() => setDeckAttrs(pe.ref, { theme: t.id })} />
          ))}
        </div>
      </Section>
      <Section title="Seitenverhältnis">
        <Seg label="Seitenverhältnis" value={deck.aspect} disabled={!editable} onChange={(a) => changeAspect(pe.ref, deck.aspect, a)} options={[{ id: '16:9', label: '16:9' }, { id: '4:3', label: '4:3' }]} />
      </Section>
    </div>
  );
}
