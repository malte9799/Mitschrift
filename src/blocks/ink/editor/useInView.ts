import { useEffect, useState, type RefObject } from 'react';

/** Liegt das Element (mit Vorlauf) im sichtbaren Bereich des Scroll-Containers? */
export function useInView(el: RefObject<HTMLElement | null>, root: RefObject<HTMLElement | null> | null, margin = '120% 0px', initial = false): boolean {
  const [seen, setSeen] = useState(initial);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver((e) => setSeen(e[e.length - 1].isIntersecting), { root: root?.current ?? null, rootMargin: margin });
    io.observe(node);
    return () => io.disconnect();
  }, [el, root, margin]);
  return seen;
}
