/**
 * Linie von Punkt zu Punkt → Element-Rahmen. Auf Folien ist eine Linie immer waagerecht in einem flachen Rahmen,
 * der um seine Mitte gedreht wird; schräge und senkrechte Linien brauchen deshalb Länge und Winkel.
 */
export function lineGeo(x1: number, y1: number, x2: number, y2: number, extraRotation = 0) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const w = Math.max(1, Math.round(Math.hypot(dx, dy)));
  const rotation = Math.round(((((Math.atan2(dy, dx) * 180) / Math.PI + extraRotation) % 360) + 360) % 360 * 10) / 10;
  return { x: Math.round((x1 + x2) / 2 - w / 2), y: Math.round((y1 + y2) / 2), w, h: 0, rotation };
}
