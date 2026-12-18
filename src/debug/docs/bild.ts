import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';

const image = (color: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${color}"/><circle cx="320" cy="180" r="90" fill="#fff"/></svg>`)}`;

const doc: DebugDoc = {
  key: 'bild',
  title: 'Debug: Bild',
  blocks: ['image'],
  doc: debugPage(
    'Doppelklick öffnet den Bild-Editor; Größe, Umbruch, Rahmen in der Optionsleiste. Darunter der leere Block zum Hochladen.',
    block('image', { src: image('#5B8DEF') }),
    block('image', { src: '' }),
  ),
};
export default doc;
