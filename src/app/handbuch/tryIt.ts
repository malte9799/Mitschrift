import { openPalette } from '@/app/paletteStore';
import { openCapture } from '@/app/capture';
import { toggleFocus } from '@/app/focusMode';
import type { HandbuchDemo } from './registry';

/**
 * Aktionen der „Ausprobieren“-Knöpfe im Handbuch (Block `hbTry`, Helfer `tryIt` in blocks.ts).
 * Bewusst nur Dinge, die etwas zeigen oder öffnen – nichts wird exportiert, geteilt, angelegt
 * oder umgestellt; den letzten Schritt macht immer man selbst.
 */
export type TryAction = HandbuchDemo | 'palette' | 'capture' | 'focus' | 'print' | `go:${string}`;

/** HandbuchPage hört darauf und schaltet Lernmodus bzw. Präsentation. */
export const HANDBUCH_DEMO_EVENT = 'mitschrift:handbuch-demo';

export function runTry(action: TryAction, navigate: (to: string) => void) {
  if (action === 'learn' || action === 'present') window.dispatchEvent(new CustomEvent<HandbuchDemo>(HANDBUCH_DEMO_EVENT, { detail: action }));
  else if (action === 'palette') openPalette();
  else if (action === 'capture') openCapture();
  else if (action === 'focus') toggleFocus();
  else if (action === 'print') window.print();
  else navigate(action.slice(3));
}
