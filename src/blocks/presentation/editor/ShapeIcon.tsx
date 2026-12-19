/** Symbol einer Form im Menü: dieselbe Geometrie wie auf der Folie, damit Symbol und Form zusammenpassen. */
import { shapePath } from '../render/SlideView';
import type { ShapeElement, ShapeKind } from '../model';

const BOX: Record<ShapeKind, [w: number, h: number]> = {
  rect: [18, 13],
  roundRect: [18, 13],
  ellipse: [18, 13],
  triangle: [18, 15],
  diamond: [17, 17],
  arrow: [19, 14],
  line: [18, 1],
  star: [20, 20],
  bubble: [18, 17],
};

export function ShapeIcon({ shape, className }: { shape: ShapeKind; className?: string }) {
  const [w, h] = BOX[shape];
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {shape === 'line' ? <path d="M5 19 19 5" /> : <path transform={`translate(${(24 - w) / 2} ${(24 - h) / 2})`} d={shapePath({ shape, w, h, radius: 4.5 } as ShapeElement)} />}
    </svg>
  );
}
