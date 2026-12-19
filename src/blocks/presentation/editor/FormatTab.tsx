/** Inspektor „Format“: Text, Form, Bild – je nach Auswahl. */
import { useState } from 'react';
import { pickImage } from '@/editor/image/files';
import { defaultTextStyle, type FontKey, type ImageElement, type ShapeElement, type SlideElement, type TextElement, type TextStyle } from '../model';
import { ColorButton } from './ColorPicker';
import { IconBtn, NumField, Row, Section, Seg, Select, Slider, useEditorTick, usePE } from './ui';

const FONTS: { id: FontKey; label: string }[] = [
  { id: 'heading', label: 'Überschrift (Thema)' },
  { id: 'body', label: 'Text (Thema)' },
  { id: 'sans', label: 'Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Mono' },
];
const WEIGHTS = [
  { id: 0, label: 'Thema' },
  { id: 400, label: 'Normal' },
  { id: 500, label: 'Mittel' },
  { id: 600, label: 'Halbfett' },
  { id: 700, label: 'Fett' },
];

const hasText = (e: SlideElement): e is TextElement | ShapeElement => e.type === 'text' || (e.type === 'shape' && !!e.doc && !!e.style);

export function FormatTab() {
  const pe = usePE();
  const { selected, theme, editable } = pe;
  if (!selected.length) return <p className="ws-hint">Wähle ein Element auf der Folie aus, um es zu formatieren.</p>;
  const ids = selected.map((e) => e.id);
  const first = selected[0];
  const allText = selected.every((e) => e.type === 'text');
  const allShapes = selected.every((e) => e.type === 'shape');
  const allImages = selected.every((e) => e.type === 'image');
  const textual = selected.filter(hasText);
  const setStyle = (p: Partial<TextStyle>) =>
    pe.patch(textual.map((e) => e.id), (e) => ({ style: { ...((e as TextElement).style ?? defaultTextStyle('body', { align: 'center', valign: 'middle' })), ...p } }) as Partial<SlideElement>);

  return (
    <div className="ws-tab" aria-disabled={!editable}>
      {textual.length > 0 && <TextSection els={textual} setStyle={setStyle} />}
      {allText && (
        <Section>
          <Row label="Füllung">
            <ColorButton theme={theme} label="Füllfarbe des Textfelds" allowNone value={(first as TextElement).fill} onChange={(c) => pe.patch(ids, () => ({ fill: c === 'none' ? undefined : c }) as Partial<SlideElement>)} />
          </Row>
        </Section>
      )}
      {allShapes && <ShapeSection els={selected as ShapeElement[]} />}
      {allImages && <ImageSection els={selected as ImageElement[]} />}
      <Section title="Darstellung">
        <Row label="Deckkraft" wide>
          <Slider label="Deckkraft" min={0} max={100} value={Math.round(first.opacity * 100)} format={(v) => `${v} %`} onChange={(v) => pe.patch(ids, () => ({ opacity: v / 100 }))} />
        </Row>
      </Section>
    </div>
  );
}

function TextSection({ els, setStyle }: { els: (TextElement | ShapeElement)[]; setStyle: (p: Partial<TextStyle>) => void }) {
  const pe = usePE();
  const { textEditor: ed, editingId, theme } = pe;
  useEditorTick(ed);
  const first = els[0];
  const st = first.style ?? defaultTextStyle('body');
  const editingHere = !!ed && !!editingId && els.some((e) => e.id === editingId);
  const run = (fn: (c: ReturnType<NonNullable<typeof ed>['chain']>) => { run: () => boolean }) => ed && fn(ed.chain().focus()).run();
  const markColor = (ed?.getAttributes('textStyle').color as string | undefined) ?? undefined;
  const heading = ed?.isActive('heading', { level: 1 }) ? 1 : ed?.isActive('heading', { level: 2 }) ? 2 : ed?.isActive('heading', { level: 3 }) ? 3 : 0;

  return (
    <>
      {editingHere && ed && (
        <Section title="Markierter Text">
          <div className="ws-btnrow">
            <IconBtn icon="bold" label="Fett" active={ed.isActive('bold')} onClick={() => run((c) => c.toggleBold())} />
            <IconBtn icon="italic" label="Kursiv" active={ed.isActive('italic')} onClick={() => run((c) => c.toggleItalic())} />
            <IconBtn icon="underline" label="Unterstrichen" active={ed.isActive('underline')} onClick={() => run((c) => c.toggleUnderline())} />
            <IconBtn icon="strike" label="Durchgestrichen" active={ed.isActive('strike')} onClick={() => run((c) => c.toggleStrike())} />
            <ColorButton theme={theme} resolved label="Textfarbe der Markierung" value={markColor ?? st.color} onChange={(c) => run((ch) => ch.setColor(c))} />
          </div>
          <div className="ws-btnrow">
            <IconBtn icon="list" label="Aufzählung" active={ed.isActive('bulletList')} onClick={() => run((c) => c.toggleBulletList())} />
            <IconBtn icon="listOrdered" label="Nummerierte Liste" active={ed.isActive('orderedList')} onClick={() => run((c) => c.toggleOrderedList())} />
            <IconBtn icon="alignLeft" label="Linksbündig" active={ed.isActive({ textAlign: 'left' })} onClick={() => run((c) => c.setTextAlign('left'))} />
            <IconBtn icon="alignCenter" label="Zentriert" active={ed.isActive({ textAlign: 'center' })} onClick={() => run((c) => c.setTextAlign('center'))} />
            <IconBtn icon="alignRight" label="Rechtsbündig" active={ed.isActive({ textAlign: 'right' })} onClick={() => run((c) => c.setTextAlign('right'))} />
          </div>
          <Row label="Absatz">
            <Select
              label="Absatzformat"
              value={heading}
              options={[{ id: 0, label: 'Text' }, { id: 1, label: 'Überschrift 1' }, { id: 2, label: 'Überschrift 2' }, { id: 3, label: 'Überschrift 3' }]}
              onChange={(v) => run((c) => (v === 0 ? c.setParagraph() : c.setHeading({ level: v as 1 | 2 | 3 })))}
            />
          </Row>
        </Section>
      )}
      <Section title={editingHere ? 'Textfeld' : 'Text'}>
        <Row label="Schrift">
          <Select label="Schriftart" value={st.font} options={FONTS} onChange={(v) => setStyle({ font: v })} />
        </Row>
        <div className="ws-grid2">
          <NumField label="Größe" value={st.size} min={8} max={400} unit="pt" onChange={(v) => setStyle({ size: Math.round(v) })} />
          <Select label="Stärke" value={st.weight} options={WEIGHTS} onChange={(v) => setStyle({ weight: v })} />
        </div>
        <Row label="Farbe">
          <ColorButton theme={theme} label="Textfarbe" value={st.color} onChange={(c) => setStyle({ color: c })} />
        </Row>
        <Row label="Ausrichtung">
          <Seg label="Waagrechte Ausrichtung" value={st.align} onChange={(v) => setStyle({ align: v })} options={[{ id: 'left', icon: 'alignLeft', title: 'Linksbündig' }, { id: 'center', icon: 'alignCenter', title: 'Zentriert' }, { id: 'right', icon: 'alignRight', title: 'Rechtsbündig' }, { id: 'justify', icon: 'alignJustify', title: 'Blocksatz' }]} />
        </Row>
        <Row label="Vertikal">
          <Seg label="Senkrechte Ausrichtung" value={st.valign} onChange={(v) => setStyle({ valign: v })} options={[{ id: 'top', icon: 'alignTop', title: 'Oben' }, { id: 'middle', icon: 'alignMiddleV', title: 'Mitte' }, { id: 'bottom', icon: 'alignBottom', title: 'Unten' }]} />
        </Row>
        <div className="ws-grid2">
          <NumField label="Zeilenhöhe" value={st.lineHeight} step={0.05} min={0.8} max={3} decimals={2} onChange={(v) => setStyle({ lineHeight: v })} />
          <label className="ws-check">
            <input type="checkbox" checked={st.autoFit} onChange={(e) => setStyle({ autoFit: e.target.checked })} />
            <span>Passend verkleinern</span>
          </label>
        </div>
      </Section>
    </>
  );
}

function ShapeSection({ els }: { els: ShapeElement[] }) {
  const pe = usePE();
  const { theme } = pe;
  const ids = els.map((e) => e.id);
  const s = els[0];
  const line = s.shape === 'line';
  const setStroke = (p: Partial<ShapeElement['stroke']>) => pe.patch(ids, (e) => ({ stroke: { ...(e as ShapeElement).stroke, ...p } }) as Partial<SlideElement>);
  return (
    <>
      <Section title="Form">
        {!line && (
          <Row label="Füllung">
            <ColorButton theme={theme} label="Füllfarbe" allowNone value={s.fill} onChange={(c) => pe.patch(ids, () => ({ fill: c }) as Partial<SlideElement>)} />
          </Row>
        )}
        <Row label="Kontur">
          <ColorButton theme={theme} label="Konturfarbe" allowNone value={s.stroke.color} onChange={(c) => setStroke({ color: c, width: c !== 'none' && !s.stroke.width ? 4 : s.stroke.width })} />
        </Row>
        <div className="ws-grid2">
          <NumField label="Stärke" value={s.stroke.width} min={0} max={80} onChange={(v) => setStroke({ width: v })} />
          <Select label="Linienart" value={s.stroke.dash} options={[{ id: 'solid', label: 'Durchgezogen' }, { id: 'dashed', label: 'Gestrichelt' }, { id: 'dotted', label: 'Gepunktet' }]} onChange={(v) => setStroke({ dash: v })} />
        </div>
        {s.shape === 'roundRect' && <NumField label="Eckenradius" value={s.radius} min={0} max={400} onChange={(v) => pe.patch(ids, () => ({ radius: v }) as Partial<SlideElement>)} />}
      </Section>
      {!line && els.length === 1 && !s.doc && pe.editable && (
        <Section>
          <button type="button" className="ws-linkbtn" onClick={() => pe.startEdit(s.id)}>
            Text in der Form hinzufügen
          </button>
        </Section>
      )}
    </>
  );
}

function ImageSection({ els }: { els: ImageElement[] }) {
  const pe = usePE();
  const ids = els.map((e) => e.id);
  const im = els[0];
  const [alt, setAlt] = useState<string | null>(null);
  return (
    <Section title="Bild">
      <Row label="Anpassung">
        <Seg label="Bildanpassung" value={im.fit} onChange={(v) => pe.patch(ids, () => ({ fit: v }) as Partial<SlideElement>)} options={[{ id: 'cover', label: 'Füllen' }, { id: 'contain', label: 'Einpassen' }]} />
      </Row>
      <NumField label="Eckenradius" value={im.radius} min={0} max={600} onChange={(v) => pe.patch(ids, () => ({ radius: v }) as Partial<SlideElement>)} />
      {els.length === 1 && (
        <>
          <label className="ws-field">
            <span className="ws-row-label">Alternativtext</span>
            <input
              className="ws-input"
              value={alt ?? im.alt}
              placeholder="Bild beschreiben"
              onChange={(e) => setAlt(e.target.value)}
              onBlur={() => {
                if (alt !== null && alt !== im.alt) pe.patch(ids, () => ({ alt }) as Partial<SlideElement>);
                setAlt(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          </label>
          <button type="button" className="ws-linkbtn" onClick={() => pickImage((src) => pe.patch(ids, () => ({ src }) as Partial<SlideElement>))}>
            {im.src ? 'Bild ersetzen …' : 'Bild wählen …'}
          </button>
        </>
      )}
    </Section>
  );
}
