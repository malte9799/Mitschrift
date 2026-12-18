import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const image = (color: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${color}"/><circle cx="320" cy="180" r="90" fill="#fff"/></svg>`)}`;

const doc: DebugDoc = {
  key: 'galerie',
  title: 'Debug: Bildergalerie',
  blocks: ['gallery'],
  doc: debugPage(
    'Darstellung wechseln (Raster, Mosaik, Karussell, Filmstreifen, Vorher/Nachher), Bilder ergänzen.',
    block('gallery', { title: 'Beispiel', items: ['#5B8DEF', '#1F8A4C', '#D9822B'].map((c, i) => ({ id: `dbg-${i}`, src: image(c), caption: `Bild ${i + 1}` })) }),
  ),
};
export default doc;
