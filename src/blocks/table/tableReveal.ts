import { pixelScale } from '@/app/docZoom';

/** So viel Luft bleibt zwischen aufgeklappter Tabelle und Rand der Seite (px). */
const PAGE_GAP = 16;

function pageOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if (overflowY === 'auto' || overflowY === 'scroll') return p;
  }
  return document.documentElement;
}

/**
 * Breite Tabellen im Rahmen:
 * - Weiche Kanten dort, wo noch etwas außerhalb liegt (`has-more-left` / `has-more-right`).
 * - Ist der Block markiert oder die Maus auf seinem Griff (`is-peek`), wächst der Rahmen über den Textrand
 *   hinaus, erst nach rechts, dann nach links, bis die ganze Tabelle zu sehen ist oder die Seite voll.
 */
export function watchTableReveal(wrapper: HTMLElement, table: HTMLTableElement): () => void {
  // Ohne Layout (Tests, DOM-Nachbauten) gibt es nichts zu beobachten.
  if (typeof ResizeObserver === 'undefined') return () => {};
  let open = false;
  let scrollBefore = 0;

  const fades = () => {
    wrapper.classList.toggle('has-more-left', wrapper.scrollLeft > 1);
    wrapper.classList.toggle('has-more-right', wrapper.scrollLeft + wrapper.clientWidth < wrapper.scrollWidth - 1);
  };

  const reveal = () => {
    const want = (wrapper.classList.contains('is-peek') || wrapper.classList.contains('is-block-selected')) && window.matchMedia('(min-width:861px)').matches;
    if (want === open) return;
    if (!want) {
      open = false;
      wrapper.style.marginLeft = wrapper.style.marginRight = '';
      return;
    }
    const extra = table.offsetWidth - wrapper.clientWidth;
    if (extra <= 1) return;
    const page = pageOf(wrapper);
    const p = page.getBoundingClientRect();
    const w = wrapper.getBoundingClientRect();
    const k = pixelScale(wrapper);
    const roomRight = Math.max(0, (p.left + page.clientWidth * k - w.right) / k - PAGE_GAP);
    const roomLeft = Math.max(0, (w.left - p.left) / k - PAGE_GAP);
    const right = Math.min(extra, roomRight);
    const left = Math.min(extra - right, roomLeft);
    open = true;
    scrollBefore = wrapper.scrollLeft;
    wrapper.style.marginLeft = `${-left}px`;
    wrapper.style.marginRight = `${-right}px`;
    wrapper.scrollTo({ left: 0, behavior: 'smooth' });
  };

  /** Nach der Bewegung: alte Scrollposition zurück, und wer die Tabelle vermisst (Griffe, Markierung), misst neu. */
  const settled = (e: TransitionEvent) => {
    if (e.target !== wrapper || !e.propertyName.startsWith('margin')) return;
    if (!open && scrollBefore) {
      wrapper.scrollLeft = scrollBefore;
      scrollBefore = 0;
    }
    wrapper.classList.toggle('is-revealed', open);
    fades();
  };

  const classes = new MutationObserver(reveal);
  classes.observe(wrapper, { attributes: true, attributeFilter: ['class'] });
  const sizes = new ResizeObserver(fades);
  sizes.observe(wrapper);
  sizes.observe(table);
  wrapper.addEventListener('scroll', fades, { passive: true });
  wrapper.addEventListener('transitionend', settled);
  return () => {
    classes.disconnect();
    sizes.disconnect();
    wrapper.removeEventListener('scroll', fades);
    wrapper.removeEventListener('transitionend', settled);
  };
}
