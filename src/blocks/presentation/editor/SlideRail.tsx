/** Folienleiste (gemeinsame `Rail` mit Folien-Vorschauen). */
import { useIsShort } from '@/hooks/useMedia';
import { memo } from 'react';
import { Rail } from '@/blocks/workspace/Rail';
import { createSlide, duplicateSlide, type Aspect, type LayoutId, type Slide, type Theme } from '../model';
import { deleteSlides, insertSlides, moveSlides, readDeck } from '../ops';
import { updateSlidesAt } from './deckOps';
import { SlideView } from '../render/SlideView';
import { usePE, type PE } from './ui';

const Thumb = memo(function Thumb({ slide, theme, aspect, width }: { slide: Slide; theme: Theme; aspect: Aspect; width: number }) {
  return <SlideView data={slide.data} theme={theme} aspect={aspect} width={width} mode="thumb" />;
});

/** Layout für eine neue Folie nach der aktuellen: Titel/Abschnitt → „Titel und Inhalt“, sonst gleiches Layout. */
export function nextLayout(pe: PE): LayoutId {
  const l = pe.slide.data.layout;
  return l === 'title' || l === 'section' || l === 'blank' ? 'titleContent' : l;
}

export function newSlide(pe: PE, layout?: LayoutId, after = pe.index) {
  const s = createSlide(layout ?? nextLayout(pe), pe.deck.aspect);
  if (insertSlides(pe.ref, after + 1, [s])) pe.setActive(s.id);
  return s;
}

export function SlideRail() {
  const pe = usePE();
  const { deck, theme, index, editable, mobile } = pe;
  const slides = deck.slides;
  const short = useIsShort();
  // Streifen unten nur hochkant; quer fehlt dafür die Höhe, dann steht die Leiste links.
  const strip = mobile && !short;
  return (
    <Rail
      items={slides.map((s) => ({ id: s.id, skip: s.data.skip }))}
      index={index}
      editable={editable}
      mobile={strip}
      noun={['Folie', 'Folien']}
      thumb={(i) => <Thumb slide={slides[i]} theme={theme} aspect={deck.aspect} width={strip ? 112 : short ? 96 : 152} />}
      onActive={(i) => pe.setActive(i)}
      onAdd={(after) => newSlide(pe, undefined, after)}
      onDuplicate={(idx) => {
        pe.commitEdit();
        // Frisch lesen: `commitEdit` hat den Text gerade erst übernommen.
        const fresh = readDeck(pe.ref)?.slides ?? slides;
        const copies = idx.map((i) => duplicateSlide(fresh[i]));
        if (!insertSlides(pe.ref, idx[idx.length - 1] + 1, copies)) return [];
        pe.setActive(copies[0].id);
        return copies.map((c) => c.id);
      }}
      onDelete={(idx) => {
        pe.commitEdit();
        deleteSlides(pe.ref, idx);
      }}
      onMove={(idx, to) => moveSlides(pe.ref, idx, to)}
      extraMenu={(idx) => {
        const all = idx.every((i) => slides[i].data.skip);
        return [{ label: all ? 'Nicht überspringen' : 'Überspringen', action: () => updateSlidesAt(pe.ref, idx, (d) => ({ ...d, skip: !all })) }];
      }}
    />
  );
}
