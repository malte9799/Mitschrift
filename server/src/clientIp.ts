/** Schlüssel für Mengenbegrenzungen je Client. */
import type { Env } from './env';

/** IPv6-Adresse auf ihr /64-Präfix kürzen (ein Anschluss bekommt meist ein ganzes /64: sonst hätte ein Angreifer 2^64 „verschiedene“ Schlüssel). */
export function ipKey(raw: string): string {
  let ip = raw.trim().toLowerCase();
  if (!ip.includes(':')) return ip;
  // IPv4-in-IPv6 (::ffff:1.2.3.4) zählt als die IPv4-Adresse.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped) return mapped[1];
  ip = ip.replace(/%.*$/, '');
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [];
  const b = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return ip;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * Die IP des Clients für Mengenbegrenzungen: nur `CF-Connecting-IP` (setzt Cloudflare, ein Client kann sie nicht fälschen).
 * `X-Forwarded-For` gilt nur lokal (`ALLOW_LOCAL_ORIGINS=1`, `wrangler dev` ohne Cloudflare davor); sonst fehlt die Angabe und alle
 * teilen sich den Schlüssel „lokal“ (lieber zu streng als umgehbar).
 */
export function clientIp(req: Request, env: Pick<Env, 'ALLOW_LOCAL_ORIGINS'>): string {
  const cf = req.headers.get('CF-Connecting-IP');
  if (cf) return ipKey(cf);
  if (env.ALLOW_LOCAL_ORIGINS === '1') {
    const xff = req.headers.get('x-forwarded-for')?.split(',')[0];
    if (xff?.trim()) return ipKey(xff);
  }
  return 'lokal';
}
