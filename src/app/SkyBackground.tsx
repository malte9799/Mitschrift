import { useEffect, useRef, useState } from 'react';

/**
 * Bewegter Himmel hinter der Seite „Verbinden“: funkelnde Sterne, langsam ziehende Wolken aus Rasterpunkten
 * und ab und zu eine Sternschnuppe. Bei hellem Theme ein Morgenhimmel mit blassen Punkten.
 *
 * Sparsam: höchstens ~30 Bilder pro Sekunde, Wolken werden einmal vorgezeichnet und nur verschoben,
 * Pause im Hintergrund-Tab, mit „Bewegung reduzieren“ ein stehendes Bild.
 */

export type Sky = 'night' | 'day';

interface Star {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
}

interface Cloud {
  img: HTMLCanvasElement;
  /** Lage als Anteil der Fläche (0–1), damit die Wolken beim Größerziehen mitwandern. */
  x: number;
  y: number;
  speed: number;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

/** Fester Zufall: derselbe Himmel bei jedem Öffnen. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Hell oder dunkel – an der Papierfarbe des aktuellen Themes abgelesen. */
function readSky(el: Element): Sky {
  const paper = getComputedStyle(el).getPropertyValue('--paper').trim();
  const m = paper.match(/^#([0-9a-f]{6})$/i);
  if (!m) return 'night';
  const n = parseInt(m[1], 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum > 128 ? 'day' : 'night';
}

/** Eine Wolke als Raster aus Punkten, deren Größe der Dichte folgt (wie ein Halbton-Druck). */
function makeCloud(rand: () => number, w: number, h: number, color: string, dpr: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * dpr);
  c.height = Math.ceil(h * dpr);
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.fillStyle = color;
  const blobs = Array.from({ length: 5 + Math.floor(rand() * 4) }, () => ({
    x: w * (0.18 + rand() * 0.64),
    y: h * (0.35 + rand() * 0.35),
    r: Math.min(w, h) * (0.22 + rand() * 0.3),
  }));
  const step = 6;
  for (let y = step / 2; y < h; y += step) {
    // Jede zweite Zeile versetzt – wirkt wie gedruckt.
    const off = (Math.round(y / step) % 2) * (step / 2);
    for (let x = step / 2 + off; x < w; x += step) {
      let d = 0;
      for (const b of blobs) {
        const k = 1 - Math.hypot((x - b.x) / b.r, (y - b.y) / (b.r * 0.62));
        if (k > 0) d += k * k;
      }
      // Unterkante flacher, Ränder weich ausfransen.
      d *= Math.min(1, (h - y) / (h * 0.25));
      d -= rand() * 0.12;
      if (d < 0.08) continue;
      const r = Math.min(1.5, 0.35 + d * 1.3);
      ctx.globalAlpha = Math.min(0.85, 0.2 + d * 0.6);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return c;
}

/** Hell oder dunkel, folgt Theme-Wechseln (Attribut am Wurzelelement oder Systemeinstellung). */
export function useSky(): Sky {
  const [sky, setSky] = useState<Sky>(() => readSky(document.documentElement));
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setSky(readSky(root));
    update();
    const mo = new MutationObserver(update);
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', update);
    return () => {
      mo.disconnect();
      mq.removeEventListener('change', update);
    };
  }, []);
  return sky;
}

export function SkyBackground({ sky }: { sky: Sky }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const night = sky === 'night';
    const dotColor = night ? '#AFC3E6' : '#9DB3DC';
    let w = 0;
    let h = 0;
    let dpr = 1;
    let stars: Star[] = [];
    let clouds: Cloud[] = [];
    let meteor: Meteor | null = null;
    let nextMeteor = 4000;

    function build() {
      const rect = canvas!.getBoundingClientRect();
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      const rand = rng(7);
      const count = night ? Math.round((w * h) / 5200) : Math.round((w * h) / 26000);
      stars = Array.from({ length: Math.min(count, 600) }, () => ({
        x: rand() * w,
        y: rand() * h,
        r: rand() < 0.08 ? 1.3 + rand() * 0.6 : 0.5 + rand() * 0.6,
        phase: rand() * Math.PI * 2,
        speed: 0.4 + rand() * 1.4,
      }));
      const cr = rng(42);
      clouds = [
        { x: 0.02, y: 0.22, w: 760, h: 300 },
        { x: 0.55, y: 0.5, w: 920, h: 360 },
        { x: 0.12, y: 0.8, w: 700, h: 280 },
        { x: 0.78, y: 0.1, w: 600, h: 240 },
      ].map((c, i) => ({
        img: makeCloud(cr, c.w, c.h, dotColor, dpr),
        x: c.x,
        y: c.y,
        speed: 3 + i * 1.6,
      }));
    }

    function draw(t: number) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, w, h);
      // Wolken: wandern nach rechts und kommen links wieder herein.
      ctx!.globalAlpha = night ? 0.6 : 0.55;
      for (const c of clouds) {
        const cw = c.img.width / dpr;
        const span = w + cw;
        const x = ((c.x * w + (t / 1000) * c.speed) % span) - cw;
        ctx!.drawImage(c.img, x, c.y * h - c.img.height / dpr / 2, cw, c.img.height / dpr);
      }
      // Sterne funkeln langsam.
      ctx!.fillStyle = night ? '#FFFFFF' : '#7C93BF';
      for (const s of stars) {
        const tw = still ? 0.7 : 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(s.phase + (t / 1000) * s.speed));
        ctx!.globalAlpha = (night ? 0.85 : 0.35) * tw;
        ctx!.beginPath();
        ctx!.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx!.fill();
      }
      // Sternschnuppe (nur nachts).
      if (meteor) {
        const len = 90;
        const n = Math.hypot(meteor.vx, meteor.vy);
        const tail = ctx!.createLinearGradient(meteor.x, meteor.y, meteor.x - (meteor.vx / n) * len, meteor.y - (meteor.vy / n) * len);
        tail.addColorStop(0, 'rgba(255,255,255,0.9)');
        tail.addColorStop(1, 'rgba(255,255,255,0)');
        ctx!.globalAlpha = Math.min(1, meteor.life);
        ctx!.strokeStyle = tail;
        ctx!.lineWidth = 1.4;
        ctx!.beginPath();
        ctx!.moveTo(meteor.x, meteor.y);
        ctx!.lineTo(meteor.x - (meteor.vx / n) * len, meteor.y - (meteor.vy / n) * len);
        ctx!.stroke();
      }
      ctx!.globalAlpha = 1;
    }

    build();
    if (still) {
      draw(0);
      const ro = new ResizeObserver(() => {
        build();
        draw(0);
      });
      ro.observe(canvas);
      return () => ro.disconnect();
    }

    let frame = 0;
    let last = 0;
    let clock = 0;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(100, now - (last || now));
      if (now - last < 33) return;
      last = now;
      clock += dt;
      if (night) {
        nextMeteor -= dt;
        if (!meteor && nextMeteor <= 0) {
          meteor = { x: w * (0.3 + Math.random() * 0.6), y: h * Math.random() * 0.35, vx: -0.55, vy: 0.22, life: 1.4 };
          nextMeteor = 9000 + Math.random() * 14000;
        }
        if (meteor) {
          meteor.x += meteor.vx * dt;
          meteor.y += meteor.vy * dt;
          meteor.life -= dt / 900;
          if (meteor.life <= 0) meteor = null;
        }
      }
      draw(clock);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (!document.hidden) frame = requestAnimationFrame(loop);
    };
    start();
    // Beim Größerziehen erst neu aufbauen, wenn es kurz ruhig ist (die Wolken neu zu rastern kostet).
    let resizeTimer = 0;
    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        build();
        draw(clock);
      }, 120);
    });
    ro.observe(canvas);
    document.addEventListener('visibilitychange', start);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(resizeTimer);
      ro.disconnect();
      document.removeEventListener('visibilitychange', start);
    };
  }, [sky]);

  return (
<canvas ref={ref} className="sky-canvas" aria-hidden="true" />
  );
}
