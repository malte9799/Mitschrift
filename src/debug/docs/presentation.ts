import type { DebugDoc } from '../debugDocs';
import { block, debugPage } from '../kit';
import { createShapeElement, createSlide, deckToJSON, type Deck, type Slide } from '@/blocks/presentation/model';

const aspect = '16:9' as const;

const title = createSlide('title', aspect, { 0: 'Debug-Präsentation', 1: 'Folien, Formen, Aufbau und Übergänge' });

// Folie mit Formen und einem Aufbau (zwei Klicks)
const shapes: Slide = createSlide('titleOnly', aspect, { 0: 'Formen und Aufbau' });
const circle = createShapeElement('ellipse', aspect, { x: 300, y: 420 });
const star = createShapeElement('star', aspect, { x: 1000, y: 420 });
circle.fill = 'theme:c2';
star.fill = 'theme:c4';
circle.build = { effect: 'fade', trigger: 'click', duration: 500, delay: 0, order: 1 };
star.build = { effect: 'fly', trigger: 'click', direction: 'left', duration: 600, delay: 0, order: 2 };
shapes.data.elements.push(circle, star, createShapeElement('arrow', aspect, { x: 720, y: 520 }));

// Zwei Folien mit demselben Kreis (gleiche ID) – „Magisch bewegen“
const magicA: Slide = createSlide('blank', aspect);
const dot = createShapeElement('ellipse', aspect, { x: 200, y: 200 });
dot.w = dot.h = 200;
magicA.data.elements.push(dot);
const magicB: Slide = createSlide('blank', aspect);
magicB.data.elements.push({ ...dot, x: 1400, y: 700, w: 400, h: 400, fill: 'theme:c3', rotation: 45 });
magicB.data.transition = { type: 'magic', duration: 900, direction: 'left' };

const content = createSlide('titleContent', aspect, { 0: 'Mit Notizen', 1: 'Erster Punkt\nZweiter Punkt' });
content.data.notes = 'Referentennotiz: nur in der Referentenansicht sichtbar.';
content.data.transition = { type: 'push', duration: 500, direction: 'left' };

const deck: Deck = { theme: 'mitschrift', aspect, slides: [title, shapes, magicA, magicB, content] };

const doc: DebugDoc = {
  key: 'presentation',
  title: 'Debug: Präsentation',
  blocks: ['presentation'],
  version: 3,
  doc: (ids) =>
    debugPage(
      'Block öffnen (Bearbeiten), Folien umblättern, „Präsentieren“ starten: Aufbau mit Klick, Übergang „Magisch bewegen“ (Folie 3 → 4), Referentenansicht mit Notizen. ⌘Z im Vollbild geht nur bis zum Öffnen zurück. Darunter eine verknüpfte Präsentationsnotiz (Öffnen, Präsentieren); in einer leeren Zeile „/Präsentation“ tippt die Auswahl an.',
      deckToJSON(deck) as unknown as ReturnType<typeof block>,
      block('presentationLink', { noteId: ids['praesentation-notiz'], title: 'Debug: Präsentationsnotiz' }),
    ),
};
export default doc;
