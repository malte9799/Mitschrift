/** Layout einer bestehenden Folie wechseln: Texte bleiben, Platzhalter werden neu angeordnet. */
import { createSlide, isRichEmpty, type Aspect, type ImageElement, type LayoutId, type SlideData, type SlideElement, type TextElement } from '../model';

export function applyLayout(data: SlideData, layout: LayoutId, aspect: Aspect): SlideData {
  const fresh = createSlide(layout, aspect).data.elements;
  const used = new Set<string>();
  const out: SlideElement[] = [];

  // Platzhalter-Texte der alten Folie je Rolle in Reihenfolge.
  const oldText = data.elements.filter((e): e is TextElement => e.type === 'text' && e.role !== 'free');
  const oldImages = data.elements.filter((e): e is ImageElement => e.type === 'image');

  for (const f of fresh) {
    if (f.type === 'text') {
      const match = oldText.find((o) => o.role === f.role && !used.has(o.id));
      if (match) {
        used.add(match.id);
        out.push({ ...match, x: f.x, y: f.y, w: f.w, h: f.h, style: { ...match.style, size: f.style.size, align: f.style.align, valign: f.style.valign, color: f.style.color } });
      } else out.push(f);
    } else if (f.type === 'image') {
      const match = oldImages.find((o) => !used.has(o.id));
      if (match) {
        used.add(match.id);
        out.push({ ...match, x: f.x, y: f.y, w: f.w, h: f.h });
      } else out.push(f);
    }
  }
  // Übrige Elemente: freie Elemente, Formen und Platzhalter mit Inhalt bleiben; leere Platzhalter fallen weg.
  const rest = data.elements.filter((e) => {
    if (used.has(e.id)) return false;
    if (e.type === 'text' && e.role !== 'free') return !isRichEmpty(e.doc);
    if (e.type === 'image' && !e.src) return false;
    return true;
  });
  // Bild-Platzhalter ganz nach hinten, damit er Texte nicht verdeckt.
  const images = out.filter((e) => e.type === 'image');
  const others = out.filter((e) => e.type !== 'image');
  return { ...data, layout, elements: [...images, ...rest.filter((e) => e.type === 'image'), ...others, ...rest.filter((e) => e.type !== 'image')] };
}
